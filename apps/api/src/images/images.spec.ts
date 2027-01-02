import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
  showImageInGallery,
} from "../test/helpers";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { TestMcpClient } from "../test/mcp-client";
import { ImageSweepService, SWEEP_GRACE_MS } from "./image-sweep.service";
import { AppConfig } from "../config/app.config";
import {
  MAX_PARALLEL_RENDERS,
  MAX_WAITING_RENDERS,
  renderSvg,
} from "./svg-render";

// 3 x 2 pixel images, one per accepted format.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);
const WEBP = Buffer.from(
  "UklGRjoAAABXRUJQVlA4IC4AAACwAQCdASoDAAIAAUAmJaACdLoABDAAAP7x3I/4DdfFtMv/vYL/3YL/3YL/WwAA",
  "base64",
);
const GIF = Buffer.from(
  "R0lGODdhAwACAIEAAMgeHgAAAAAAAAAAACwAAAAAAwACAAAIBgABCBwYEAA7",
  "base64",
);
const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAMDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDkKKKK8U/TD//Z",
  "base64",
);

const API = "http://localhost:3021/v1";

interface Session {
  userId: string;
  cookie: string;
  csrfToken: string;
}

describe("Image uploads and entity galleries (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let storage: InMemoryImageStorage;
  let owner: Session;
  let stranger: Session;
  let projectSlug: string;
  let projectId: string;

  beforeAll(async () => {
    const created = await createTestApp();
    ({ app, prisma, module } = created);
    storage = created.imageStorage as InMemoryImageStorage;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    storage.objects.clear();
    owner = await signIn("owner@example.com");
    stranger = await signIn("stranger@example.com");
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .send({ name: "Gallery World" })
      .expect(201);
    projectSlug = res.body.slug;
    projectId = res.body.id;
  });

  async function signIn(email: string): Promise<Session> {
    const auth = await createAuthenticatedUser(prisma, module, { email });
    return {
      userId: auth.user.id,
      cookie: auth.cookie,
      csrfToken: auth.csrfToken,
    };
  }

  function upload(
    file: Buffer,
    options: { as?: Session; filename?: string; contentType?: string } = {},
  ) {
    const as = options.as ?? owner;
    return request(app.getHttpServer())
      .post(`/v1/projects/${projectSlug}/images`)
      .set("Cookie", as.cookie)
      .set("x-csrf-token", as.csrfToken)
      .attach("file", file, {
        filename: options.filename ?? "picture.png",
        contentType: options.contentType ?? "image/png",
      });
  }

  async function uploaded(file: Buffer = PNG): Promise<string> {
    const res = await upload(file).expect(201);
    return res.body.id as string;
  }

  function call(
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
    as: Session = owner,
  ) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", as.cookie)
      .set("x-csrf-token", as.csrfToken);
    return body ? req.send(body) : req;
  }

  async function createCharacter(name: string): Promise<string> {
    const res = await call("post", "/entities", {
      type: "CHARACTER",
      name,
    }).expect(201);
    return res.body.slug as string;
  }

  async function addToGallery(slug: string, imageId: string, extra = {}) {
    const res = await call("post", `/entities/${slug}/images`, {
      imageId,
      ...extra,
    }).expect(201);
    return res.body as { imageId: string; isProfile: boolean }[];
  }

  async function setVisibility(visibility: "PUBLIC" | "UNLISTED" | "PRIVATE") {
    await call("patch", "", { visibility }).expect(200);
  }

  function fetchImage(id: string) {
    return request(app.getHttpServer())
      .get(`/v1/images/${id}`)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      });
  }

  async function imageUrlOf(slug: string): Promise<string | null> {
    const res = await call("get", `/entities/${slug}`).expect(200);
    return res.body.imageUrl as string | null;
  }

  describe("upload", () => {
    it("stores a PNG and answers with its id, URL, size, and dimensions", async () => {
      const res = await upload(PNG).expect(201);

      expect(res.body).toEqual({
        id: expect.any(String),
        url: `${API}/images/${res.body.id}`,
        width: 3,
        height: 2,
        contentType: "image/png",
        byteSize: PNG.byteLength,
      });
      const row = await prisma.image.findUniqueOrThrow({
        where: { id: res.body.id },
      });
      expect(row.storageKey).toMatch(
        new RegExp(`^test/projects/${projectId}/images/[0-9a-f-]{36}$`),
      );
      expect(row.uploadedById).toBe(owner.userId);
      expect(storage.objects.get(row.storageKey)).toEqual({
        body: PNG,
        contentType: "image/png",
      });
    });

    it.each([
      ["JPEG", JPEG, "image/jpeg"],
      ["WebP", WEBP, "image/webp"],
      ["GIF", GIF, "image/gif"],
    ])("accepts a %s image", async (_name, file, contentType) => {
      const res = await upload(file, {
        filename: "picture.bin",
        contentType: "application/octet-stream",
      }).expect(201);
      expect(res.body).toMatchObject({ width: 3, height: 2, contentType });
    });

    it("detects the type from the bytes when the declared content type is wrong", async () => {
      const res = await upload(GIF, { contentType: "image/png" }).expect(201);
      expect(res.body.contentType).toBe("image/gif");
    });

    it("refuses text sent as an image/png file and stores nothing", async () => {
      const res = await upload(Buffer.from("<html>not an image</html>"), {
        contentType: "image/png",
      }).expect(415);

      expect(res.body.message).toBe(
        "Upload a PNG, JPEG, WebP, GIF, or SVG image.",
      );
      expect(await prisma.image.count()).toBe(0);
      expect(storage.objects.size).toBe(0);
    });

    it("stores an SVG with script as a PNG picture, so the script can never run", async () => {
      const svg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="3" height="2" onload="alert(1)"><script>alert(document.cookie)</script><rect width="3" height="2" fill="red"/></svg>',
      );

      const res = await upload(svg, {
        filename: "emblem.svg",
        contentType: "image/svg+xml",
      }).expect(201);

      expect(res.body.contentType).toBe("image/png");
      const row = await prisma.image.findUniqueOrThrow({
        where: { id: res.body.id },
      });
      expect(storage.objects.get(row.storageKey)?.body.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      for (const object of storage.objects.values()) {
        expect(["image/png", "image/webp"]).toContain(object.contentType);
        expect(object.body.toString("latin1")).not.toMatch(/<script|alert/);
      }
      const served = await request(app.getHttpServer())
        .get(`/v1/images/${res.body.id}`)
        .set("Cookie", owner.cookie)
        .expect(200);
      expect(served.headers["content-type"]).toBe("image/png");
    });

    it("answers 503 with Retry-After to an SVG upload while the renderer is full, and stores nothing", async () => {
      // Slow renders that fill every slot and the queue until aborted.
      const slow = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><defs><radialGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></radialGradient></defs>${'<circle cx="50" cy="50" r="70" fill="url(#g)" opacity="0.5"/>'.repeat(9000)}</svg>`,
      );
      const busy = Array.from(
        { length: MAX_PARALLEL_RENDERS + MAX_WAITING_RENDERS },
        () => {
          const controller = new AbortController();
          const done = renderSvg(slow, { signal: controller.signal }).catch(
            () => undefined,
          );
          return { controller, done };
        },
      );
      try {
        const res = await upload(
          Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg" width="3" height="2"><rect width="3" height="2"/></svg>',
          ),
          { filename: "emblem.svg", contentType: "image/svg+xml" },
        ).expect(503);

        expect(res.headers["retry-after"]).toBe("30");
        expect(res.body.message).toBe(
          "Too many SVG files are being turned into pictures right now. Try again in a minute.",
        );
        expect(await prisma.image.count()).toBe(0);
      } finally {
        busy.forEach(({ controller }) => controller.abort());
        await Promise.all(busy.map(({ done }) => done));
      }
    });

    it("refuses an SVG that links to a local file and stores nothing", async () => {
      const svg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="3" height="2"><image href="file:///etc/passwd" width="3" height="2"/></svg>',
      );

      const res = await upload(svg, {
        filename: "emblem.svg",
        contentType: "image/svg+xml",
      }).expect(415);

      expect(res.body.message).toBe(
        "This SVG links to a file or web address. Embed pictures as PNG, JPEG, GIF, or WebP data, and link only to parts of the same SVG.",
      );
      expect(await prisma.image.count()).toBe(0);
      expect(storage.objects.size).toBe(0);
    });

    it("refuses a file over 8 MB", async () => {
      const big = Buffer.concat([PNG, Buffer.alloc(8 * 1024 * 1024)]);
      await upload(big).expect(413);
      expect(await prisma.image.count()).toBe(0);
      expect(storage.objects.size).toBe(0);
    });

    it("refuses an upload with many extra form fields", async () => {
      let req = upload(PNG);
      for (let i = 0; i < 50; i++) req = req.field(`extra${i}`, "x");

      const res = await req.expect(400);

      expect(res.body.message).toBe("Too many fields");
      expect(await prisma.image.count()).toBe(0);
    });

    it("refuses an upload with a large text field", async () => {
      const res = await upload(PNG)
        .field("note", "x".repeat(10_000))
        .expect(400);

      expect(res.body.message).toBe("Field value too long - note");
      expect(await prisma.image.count()).toBe(0);
    });

    it("asks for the file field when none is attached", async () => {
      const res = await call("post", "/images").expect(400);
      expect(res.body.message).toBe(
        'Attach the image as the multipart field "file".',
      );
    });

    it("refuses an upload to someone else's project", async () => {
      await upload(PNG, { as: stranger }).expect(404);
      expect(await prisma.image.count()).toBe(0);
      expect(storage.objects.size).toBe(0);
    });
  });

  describe("serving", () => {
    it("serves a private project's image to its owner, kept out of shared caches", async () => {
      const id = await uploaded();
      const res = await fetchImage(id).set("Cookie", owner.cookie).expect(200);

      expect(res.body).toEqual(PNG);
      expect(res.headers["content-type"]).toBe("image/png");
      expect(res.headers["cache-control"]).toBe(
        "private, max-age=300, must-revalidate",
      );
      expect(res.headers["cross-origin-resource-policy"]).toBe("cross-origin");
    });

    it("answers 404 for a private image to anonymous readers and other users", async () => {
      const id = await uploaded();
      await fetchImage(id).expect(404);
      await fetchImage(id).set("Cookie", stranger.cookie).expect(404);
    });

    it("serves a private image to an API key of its project only", async () => {
      const id = await uploaded();
      const keys = module.get(ApiKeysService);
      const own = await keys.create(projectId, owner.userId, {
        name: "own",
        permissions: "READ_ONLY",
      });
      const other = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .send({ name: "Other World" })
        .expect(201);
      const foreign = await keys.create(other.body.id, owner.userId, {
        name: "foreign",
        permissions: "READ_ONLY",
      });

      await fetchImage(id)
        .set("Authorization", `Bearer ${own.key}`)
        .expect(200);
      await fetchImage(id)
        .set("Authorization", `Bearer ${foreign.key}`)
        .expect(404);
    });

    it.each(["PUBLIC", "UNLISTED"] as const)(
      "serves a %s project's image without auth, cached briefly and revalidated",
      async (visibility) => {
        const id = await uploaded();
        await showImageInGallery(prisma, projectId, id);
        await setVisibility(visibility);

        const res = await fetchImage(id).expect(200);
        expect(res.body).toEqual(PNG);
        expect(res.headers["cache-control"]).toBe(
          "public, max-age=300, s-maxage=86400, must-revalidate",
        );
        expect(res.headers["set-cookie"]).toBeUndefined();
      },
    );

    it("answers a matching If-None-Match with 304", async () => {
      const id = await uploaded();
      await showImageInGallery(prisma, projectId, id);
      await setVisibility("PUBLIC");
      const first = await fetchImage(id).expect(200);
      await fetchImage(id)
        .set("If-None-Match", first.headers.etag as string)
        .expect(304);
    });

    it("stops serving an image to anonymous readers once its project is private, revalidation included", async () => {
      const id = await uploaded();
      await showImageInGallery(prisma, projectId, id);
      await setVisibility("PUBLIC");
      const first = await fetchImage(id).expect(200);
      const etag = first.headers.etag as string;

      await setVisibility("PRIVATE");

      await fetchImage(id).expect(404);
      await fetchImage(id).set("If-None-Match", etag).expect(404);
      await fetchImage(id)
        .set("Cookie", owner.cookie)
        .set("If-None-Match", etag)
        .expect(304);
    });

    it("keeps a public world's image from anonymous readers while only a secret entity's gallery uses it", async () => {
      const id = await uploaded();
      await showImageInGallery(prisma, projectId, id, {
        name: "Hidden Heir",
        secret: true,
      });
      await setVisibility("PUBLIC");

      await fetchImage(id).expect(404);
      const res = await fetchImage(id).set("Cookie", owner.cookie).expect(200);
      expect(res.headers["cache-control"]).toBe(
        "private, max-age=300, must-revalidate",
      );
    });

    it("keeps a public world's image that only a scene after the story cutoff shows from anonymous readers", async () => {
      const id = await uploaded();
      const battle = await prisma.timelineEvent.create({
        data: { projectId, name: "Battle", date: "1800-01-01", sortOrder: 0 },
      });
      const work = await prisma.work.create({
        data: {
          projectId,
          title: "Saga",
          slug: "saga",
          chronologicalOrder: 0,
          releaseOrder: 0,
          publishManuscript: true,
        },
      });
      const chapter = await prisma.chapter.create({
        data: { projectId, workId: work.id, title: "One", sequenceNumber: 1 },
      });
      await prisma.scene.create({
        data: {
          projectId,
          chapterId: chapter.id,
          sequenceNumber: 1,
          timelineEventId: battle.id,
          description: `![The battle](image:${id})`,
        },
      });
      await prisma.project.update({
        where: { id: projectId },
        data: { publicUntilDate: "1500-01-01" },
      });
      await setVisibility("PUBLIC");

      await fetchImage(id).expect(404);
    });

    it("keeps a public world's image that nothing uses from anonymous readers", async () => {
      const id = await uploaded();
      await setVisibility("PUBLIC");

      await fetchImage(id).expect(404);
    });

    it("answers 404 for an unknown image", async () => {
      await fetchImage("no-such-image").expect(404);
    });
  });

  describe("gallery", () => {
    it("makes the first image the profile image and shows it as the entity's image", async () => {
      const slug = await createCharacter("Ahsoka");
      const first = await uploaded();
      const second = await uploaded(GIF);

      await addToGallery(slug, first, { label: "Clone Wars" });
      const gallery = await addToGallery(slug, second, {
        label: "Rebels",
        caption: "Older, on Lothal",
      });

      expect(gallery).toEqual([
        {
          imageId: first,
          url: `${API}/images/${first}`,
          label: "Clone Wars",
          caption: null,
          position: 0,
          isProfile: true,
          crop: { x: 50, y: 50 },
          width: 3,
          height: 2,
          contentType: "image/png",
          byteSize: PNG.byteLength,
        },
        {
          imageId: second,
          url: `${API}/images/${second}`,
          label: "Rebels",
          caption: "Older, on Lothal",
          position: 1,
          isProfile: false,
          crop: { x: 50, y: 50 },
          width: 3,
          height: 2,
          contentType: "image/gif",
          byteSize: GIF.byteLength,
        },
      ]);
      expect(await imageUrlOf(slug)).toBe(`${API}/images/${first}`);
      const entity = await call("get", `/entities/${slug}`).expect(200);
      expect(entity.body.gallery).toEqual(gallery);
      expect(entity.body.imageCrop).toEqual({ x: 50, y: 50 });
      // The URL is computed when read; the column keeps external URLs only.
      const stored = await prisma.entity.findFirstOrThrow({ where: { slug } });
      expect(stored.imageUrl).toBeNull();
    });

    it("moves the profile image to the one the user chooses", async () => {
      const slug = await createCharacter("Ahsoka");
      const first = await uploaded();
      const second = await uploaded();
      await addToGallery(slug, first);
      await addToGallery(slug, second);

      const res = await call("patch", `/entities/${slug}/images/${second}`, {
        isProfile: true,
      }).expect(200);

      expect(
        res.body.map((g: { imageId: string; isProfile: boolean }) => [
          g.imageId,
          g.isProfile,
        ]),
      ).toEqual([
        [first, false],
        [second, true],
      ]);
      expect(await imageUrlOf(slug)).toBe(`${API}/images/${second}`);
    });

    it("refuses a second profile image in the database itself", async () => {
      const slug = await createCharacter("Ahsoka");
      const first = await uploaded();
      const second = await uploaded();
      await addToGallery(slug, first);
      await addToGallery(slug, second);
      const entity = await prisma.entity.findFirstOrThrow({ where: { slug } });

      await expect(
        prisma.entityImage.update({
          where: {
            entityId_imageId: { entityId: entity.id, imageId: second },
          },
          data: { isProfile: true },
        }),
      ).rejects.toMatchObject({ code: "P2002" });
    });

    it("relabels, recaptions, and reorders images", async () => {
      const slug = await createCharacter("Ahsoka");
      const [a, b, c] = [await uploaded(), await uploaded(), await uploaded()];
      for (const id of [a, b, c]) await addToGallery(slug, id);

      await call("patch", `/entities/${slug}/images/${b}`, {
        label: "Turnaround",
        caption: "Front, side, back",
      }).expect(200);
      const res = await call("put", `/entities/${slug}/images/order`, {
        imageIds: [c, a, b],
      }).expect(200);

      expect(
        res.body.map(
          (g: { imageId: string; position: number; label: string | null }) => [
            g.imageId,
            g.position,
            g.label,
          ],
        ),
      ).toEqual([
        [c, 0, null],
        [a, 1, null],
        [b, 2, "Turnaround"],
      ]);
      expect(res.body[2].caption).toBe("Front, side, back");
    });

    it("positions an image in its frame and shows the profile image's position wherever the entity appears", async () => {
      const ahsoka = await createCharacter("Ahsoka");
      const anakin = await createCharacter("Anakin");
      const [profile, other] = [await uploaded(), await uploaded()];
      await addToGallery(ahsoka, profile);
      await addToGallery(ahsoka, other);
      await call("post", "/relationships", {
        sourceEntitySlug: anakin,
        targetEntitySlug: ahsoka,
        label: "Mentor of",
        targetLabel: "Apprentice of",
      }).expect(201);

      const res = await call("patch", `/entities/${ahsoka}/images/${profile}`, {
        crop: { x: 50, y: 20.04 },
      }).expect(200);

      expect(
        res.body.map((g: { imageId: string; crop: object }) => [
          g.imageId,
          g.crop,
        ]),
      ).toEqual([
        [profile, { x: 50, y: 20 }],
        [other, { x: 50, y: 50 }],
      ]);
      const entity = await call("get", `/entities/${ahsoka}`).expect(200);
      expect(entity.body.imageCrop).toEqual({ x: 50, y: 20 });
      const list = await call("get", "/entities?type=CHARACTER").expect(200);
      expect(
        list.body.map((e: { name: string; imageCrop: unknown }) => [
          e.name,
          e.imageCrop,
        ]),
      ).toEqual(
        expect.arrayContaining([
          ["Ahsoka", { x: 50, y: 20 }],
          ["Anakin", null],
        ]),
      );
      await setVisibility("PUBLIC");
      const relationships = await request(app.getHttpServer())
        .get(`/v1/worlds/${projectSlug}/relationships`)
        .expect(200);
      expect(relationships.body).toMatchObject([
        {
          sourceEntity: { name: "Anakin", imageCrop: null },
          targetEntity: { name: "Ahsoka", imageCrop: { x: 50, y: 20 } },
        },
      ]);
    });

    it("refuses a crop outside 0 to 100 and leaves the image as it was", async () => {
      const slug = await createCharacter("Ahsoka");
      const id = await uploaded();
      await addToGallery(slug, id);

      for (const crop of [{ x: 50, y: 101 }, { x: -1, y: 50 }, { x: "top" }]) {
        await call("patch", `/entities/${slug}/images/${id}`, { crop }).expect(
          400,
        );
      }

      const gallery = await call("get", `/entities/${slug}/images`).expect(200);
      expect(gallery.body[0].crop).toEqual({ x: 50, y: 50 });
    });

    it("refuses an order that leaves out an image", async () => {
      const slug = await createCharacter("Ahsoka");
      const [a, b] = [await uploaded(), await uploaded()];
      await addToGallery(slug, a);
      await addToGallery(slug, b);

      await call("put", `/entities/${slug}/images/order`, {
        imageIds: [b],
      }).expect(400);
    });

    it("promotes the first remaining image when the profile image is removed", async () => {
      const slug = await createCharacter("Ahsoka");
      const [a, b] = [await uploaded(), await uploaded()];
      await addToGallery(slug, a);
      await addToGallery(slug, b);

      const res = await call("delete", `/entities/${slug}/images/${a}`).expect(
        200,
      );
      expect(res.body).toMatchObject([
        { imageId: b, position: 0, isProfile: true },
      ]);
      expect(res.body).toHaveLength(1);
      expect(await imageUrlOf(slug)).toBe(`${API}/images/${b}`);

      await call("delete", `/entities/${slug}/images/${b}`).expect(200);
      expect(await imageUrlOf(slug)).toBeNull();
      // The file is kept for undo; the sweep decides when it can go.
      expect(await prisma.image.count()).toBe(2);
    });

    it("gives every entity type a gallery", async () => {
      for (const type of ["LOCATION", "ORGANIZATION", "ITEM"]) {
        const created = await call("post", "/entities", {
          type,
          name: `A ${type.toLowerCase()}`,
        }).expect(201);
        await addToGallery(created.body.slug, await uploaded());
        expect(await imageUrlOf(created.body.slug)).toMatch(
          new RegExp(`^${API}/images/`),
        );
      }
    });

    it("refuses an image uploaded to another project", async () => {
      const slug = await createCharacter("Ahsoka");
      const other = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .send({ name: "Other World" })
        .expect(201);
      const foreign = await request(app.getHttpServer())
        .post(`/v1/projects/${other.body.slug}/images`)
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
        .expect(201);

      await call("post", `/entities/${slug}/images`, {
        imageId: foreign.body.id,
      }).expect(404);
    });

    it("refuses gallery changes from someone else", async () => {
      const slug = await createCharacter("Ahsoka");
      const id = await uploaded();
      await call(
        "post",
        `/entities/${slug}/images`,
        { imageId: id },
        stranger,
      ).expect(404);
      expect(await prisma.entityImage.count()).toBe(0);
    });

    it("lets a directly set external image URL replace the profile image", async () => {
      const slug = await createCharacter("Ahsoka");
      const id = await uploaded();
      await addToGallery(slug, id);

      const res = await call("patch", `/entities/${slug}`, {
        imageUrl: "https://example.com/ahsoka.png",
      }).expect(200);

      expect(res.body.imageUrl).toBe("https://example.com/ahsoka.png");
      expect(res.body.gallery).toMatchObject([
        { imageId: id, isProfile: false },
      ]);
      const list = await call("get", "/entities").expect(200);
      expect(list.body[0].imageUrl).toBe("https://example.com/ahsoka.png");
    });
  });

  describe("history and undo", () => {
    async function latestEntry(slug: string) {
      const entity = await prisma.entity.findFirstOrThrow({ where: { slug } });
      const res = await call(
        "get",
        `/history?targetModel=Entity&targetId=${entity.id}`,
      ).expect(200);
      return res.body.entries[0] as {
        id: string;
        operation: string;
        beforeData: Record<string, unknown>;
        afterData: Record<string, unknown>;
      };
    }

    it("records a gallery change as an entity update that undo reverses", async () => {
      const slug = await createCharacter("Ahsoka");
      const [a, b] = [await uploaded(), await uploaded()];
      await addToGallery(slug, a, { label: "Clone Wars" });
      await addToGallery(slug, b, { label: "Rebels" });
      await call("delete", `/entities/${slug}/images/${a}`).expect(200);

      const entry = await latestEntry(slug);
      expect(entry.operation).toBe("UPDATE");
      expect(entry.beforeData.images).toEqual([
        "1. Clone Wars (profile)",
        "2. Rebels",
      ]);
      expect(entry.afterData.images).toEqual(["1. Rebels (profile)"]);

      await call("post", `/history/${entry.id}/undo`).expect(200);

      const gallery = await call("get", `/entities/${slug}/images`).expect(200);
      expect(
        gallery.body.map(
          (g: { imageId: string; position: number; isProfile: boolean }) => [
            g.imageId,
            g.position,
            g.isProfile,
          ],
        ),
      ).toEqual([
        [a, 0, true],
        [b, 1, false],
      ]);
      expect(await imageUrlOf(slug)).toBe(`${API}/images/${a}`);
    });

    it("records repositioning an image as its own change, which undo reverses", async () => {
      const slug = await createCharacter("Han");
      const id = await uploaded();
      await addToGallery(slug, id, { label: "Bespin" });
      await call("patch", `/entities/${slug}/images/${id}`, {
        crop: { x: 50, y: 15 },
      }).expect(200);

      const entry = (await latestEntry(slug)) as Awaited<
        ReturnType<typeof latestEntry>
      > & { summary: string };
      expect(entry.beforeData.images).toEqual(["1. Bespin (profile)"]);
      expect(entry.afterData.images).toEqual([
        "1. Bespin (crop 50%, 15%) (profile)",
      ]);
      expect(entry.summary).toBe("Repositioned image 'Bespin' in its frame");

      await call("post", `/history/${entry.id}/undo`).expect(200);

      const gallery = await call("get", `/entities/${slug}/images`).expect(200);
      expect(gallery.body[0].crop).toEqual({ x: 50, y: 50 });
    });

    it("brings the gallery back when an entity deletion is undone", async () => {
      const slug = await createCharacter("Ahsoka");
      const id = await uploaded();
      await addToGallery(slug, id, { label: "Clone Wars" });
      const entity = await prisma.entity.findFirstOrThrow({ where: { slug } });
      await call("delete", `/entities/${slug}`).expect(204);

      const res = await call(
        "get",
        `/history?targetModel=Entity&targetId=${entity.id}`,
      ).expect(200);
      await call("post", `/history/${res.body.entries[0].id}/undo`).expect(200);

      const gallery = await call("get", `/entities/${slug}/images`).expect(200);
      expect(gallery.body).toMatchObject([
        { imageId: id, label: "Clone Wars", isProfile: true },
      ]);
      expect(await imageUrlOf(slug)).toBe(`${API}/images/${id}`);
    });
  });

  it("refuses an image past 20,000 in one world", async () => {
    await uploaded();
    const row = await prisma.image.findFirstOrThrow({ omit: { id: true } });
    await prisma.image.createMany({
      data: Array.from({ length: 19_999 }, (_, n) => ({
        ...row,
        storageKey: `${row.storageKey}-${n}`,
      })),
    });

    const { body } = await upload(PNG).expect(400);

    expect(body.message).toBe(
      "This world has 20,000 images. Delete some before you add more.",
    );
  });

  describe("image sweep", () => {
    const later = () => new Date(Date.now() + SWEEP_GRACE_MS + 60_000);

    it("deletes images nothing refers to, row and object, and keeps the rest", async () => {
      const slug = await createCharacter("Ahsoka");
      const inGallery = await uploaded();
      const removedButUndoable = await uploaded();
      const inMarkdown = await uploaded();
      const inDescription = await uploaded();
      const unused = await uploaded();
      await addToGallery(slug, inGallery);
      await addToGallery(slug, removedButUndoable);
      await call(
        "delete",
        `/entities/${slug}/images/${removedButUndoable}`,
      ).expect(200);
      await call("post", "/lore", {
        title: "Shili",
        content: `![The homeworld](image:${inMarkdown})`,
      }).expect(201);
      await call("patch", `/entities/${slug}`, {
        description: `Seen here: ![](image:${inDescription})`,
      }).expect(200);
      const unusedKey = (
        await prisma.image.findUniqueOrThrow({ where: { id: unused } })
      ).storageKey;

      const deleted = await module.get(ImageSweepService).sweep(later());

      expect(deleted).toEqual([unused]);
      expect(
        (await prisma.image.findMany({ select: { id: true } }))
          .map((i) => i.id)
          .sort(),
      ).toEqual(
        [inGallery, removedButUndoable, inMarkdown, inDescription].sort(),
      );
      expect(storage.objects.has(unusedKey)).toBe(false);
      expect(storage.objects.size).toBe(4);
    });

    it("reads a world once for many unused images", async () => {
      const slug = await createCharacter("Ahsoka");
      const ids: string[] = [];
      for (let n = 0; n < 4; n += 1) ids.push(await uploaded());
      await call("patch", `/entities/${slug}`, {
        description: `![](image:${ids[1]}) ![](image:${ids[3]})`,
      }).expect(200);
      // Each transaction searches the whole world for the images it checks.
      const transactions = vi.spyOn(prisma, "$transaction");

      const deleted = await module.get(ImageSweepService).sweep(later());

      expect(transactions).toHaveBeenCalledTimes(1);
      transactions.mockRestore();
      expect(deleted.sort()).toEqual([ids[0]!, ids[2]!].sort());
    });

    it("keeps unused images during the grace period", async () => {
      await uploaded();
      expect(await module.get(ImageSweepService).sweep()).toEqual([]);
      expect(await prisma.image.count()).toBe(1);
    });

    it("keeps an image only a secret section shows, after the history that mentions it is gone", async () => {
      const slug = await createCharacter("Ahsoka");
      const id = await uploaded();
      await prisma.textSection.create({
        data: {
          id: "ahsokasecret000000000000",
          projectId,
          entityId: (
            await prisma.entity.findFirstOrThrow({ where: { projectId, slug } })
          ).id,
          field: "notes",
          body: `![](image:${id})`,
        },
      });
      await prisma.ledgerEntry.deleteMany({ where: { projectId } });

      expect(await module.get(ImageSweepService).sweep(later())).toEqual([]);
    });

    it("deletes a removed image once the ledger no longer holds its entry", async () => {
      const slug = await createCharacter("Ahsoka");
      const id = await uploaded();
      await addToGallery(slug, id);
      await call("delete", `/entities/${slug}/images/${id}`).expect(200);
      await prisma.ledgerEntry.deleteMany({ where: { projectId } });

      expect(await module.get(ImageSweepService).sweep(later())).toEqual([id]);
    });

    it("deletes a project's image files with the project", async () => {
      await uploaded();
      await uploaded();
      expect(storage.objects.size).toBe(2);

      await call("delete", "").expect(204);

      expect(storage.objects.size).toBe(0);
    });
  });

  describe("image URLs follow configuration", () => {
    it("returns URLs on the configured API host everywhere without changing stored data", async () => {
      const slug = await createCharacter("Ahsoka");
      const id = await uploaded();
      await addToGallery(slug, id, { label: "Clone Wars" });
      await setVisibility("PUBLIC");
      const before = await prisma.entity.findFirstOrThrow({ where: { slug } });

      const moved = "https://api.example.test/v1";
      vi.spyOn(module.get(AppConfig), "publicUrl", "get").mockReturnValue(
        "https://api.example.test",
      );

      const record = await call("get", `/entities/${slug}`).expect(200);
      const list = await call("get", "/entities").expect(200);
      const preview = await call(
        "get",
        `/references/resolve?target=Ahsoka`,
      ).expect(200);
      const article = await request(app.getHttpServer())
        .get(`/v1/worlds/${projectSlug}/entities/${slug}`)
        .expect(200);
      const searchIndex = await request(app.getHttpServer())
        .get(`/v1/worlds/${projectSlug}/search-index`)
        .expect(200);

      const url = `${moved}/images/${id}`;
      expect(record.body.imageUrl).toBe(url);
      expect(record.body.gallery[0].url).toBe(url);
      expect(list.body[0].imageUrl).toBe(url);
      expect(preview.body.Ahsoka).toMatchObject({
        status: "resolved",
        target: { name: "Ahsoka", imageUrl: url },
      });
      expect(article.body.imageUrl).toBe(url);
      expect(article.body.gallery[0].url).toBe(url);
      expect(searchIndex.body[0]).toMatchObject({
        title: "Ahsoka",
        imageUrl: url,
      });
      expect(await prisma.entity.findFirstOrThrow({ where: { slug } })).toEqual(
        before,
      );
    });

    it("shows the image of an entity nested in another record", async () => {
      const ahsoka = await createCharacter("Ahsoka");
      const anakin = await createCharacter("Anakin");
      const id = await uploaded();
      await addToGallery(ahsoka, id);
      await call("post", "/relationships", {
        sourceEntitySlug: anakin,
        targetEntitySlug: ahsoka,
        label: "Mentor of",
        targetLabel: "Apprentice of",
      }).expect(201);
      await setVisibility("PUBLIC");

      const res = await request(app.getHttpServer())
        .get(`/v1/worlds/${projectSlug}/relationships`)
        .expect(200);

      expect(res.body).toMatchObject([
        {
          label: "Mentor of",
          sourceEntity: { name: "Anakin", imageUrl: null },
          targetEntity: { name: "Ahsoka", imageUrl: `${API}/images/${id}` },
        },
      ]);
    });

    it("treats sending back the shown profile URL as no change", async () => {
      const slug = await createCharacter("Ahsoka");
      const id = await uploaded();
      await addToGallery(slug, id);

      const res = await call("patch", `/entities/${slug}`, {
        imageUrl: `${API}/images/${id}`,
      }).expect(200);

      expect(res.body.gallery).toMatchObject([
        { imageId: id, isProfile: true },
      ]);
      const stored = await prisma.entity.findFirstOrThrow({ where: { slug } });
      expect(stored.imageUrl).toBeNull();
    });
  });

  describe("public wiki and MCP", () => {
    it("shows the profile image and gallery on a public entity article", async () => {
      const slug = await createCharacter("Ahsoka");
      const id = await uploaded();
      await addToGallery(slug, id, { label: "Clone Wars", caption: "Padawan" });
      await call("patch", `/entities/${slug}/images/${id}`, {
        crop: { x: 30, y: 50 },
      }).expect(200);
      await setVisibility("PUBLIC");

      const res = await request(app.getHttpServer())
        .get(`/v1/worlds/${projectSlug}/entities/${slug}`)
        .expect(200);

      expect(res.body.imageUrl).toBe(`${API}/images/${id}`);
      expect(res.body.imageCrop).toEqual({ x: 30, y: 50 });
      expect(res.body.gallery).toEqual([
        {
          imageId: id,
          url: `${API}/images/${id}`,
          label: "Clone Wars",
          caption: "Padawan",
          isProfile: true,
          crop: { x: 30, y: 50 },
          width: 3,
          height: 2,
        },
      ]);
    });

    it("includes image URLs in get_entity", async () => {
      const slug = await createCharacter("Ahsoka");
      const id = await uploaded();
      await addToGallery(slug, id, { label: "Clone Wars" });
      const key = await module
        .get(ApiKeysService)
        .create(projectId, owner.userId, {
          name: "mcp",
          permissions: "READ_ONLY",
        });
      const mcp = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, key.key);

      const res = await mcp.call<{
        imageUrl: string;
        gallery: { url: string; label: string; isProfile: boolean }[];
      }>("get_entity", { entitySlug: slug });

      expect(res.ok).toBe(true);
      expect(res.data.imageUrl).toBe(`${API}/images/${id}`);
      expect(res.data.gallery).toMatchObject([
        { url: `${API}/images/${id}`, label: "Clone Wars", isProfile: true },
      ]);
    });
  });
});
