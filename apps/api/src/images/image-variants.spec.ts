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
import { createHash } from "crypto";
import request from "supertest";
import sharp from "sharp";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
  showImageInGallery,
} from "../test/helpers";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { ImageSweepService, SWEEP_GRACE_MS } from "./image-sweep.service";
import { backfillImageVariants } from "./variant-backfill";

/** A solid-colour PNG of the given size. */
function png(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: "#3366cc" },
  })
    .png()
    .toBuffer();
}

/** Format, size, and frame count of image bytes. */
async function decoded(bytes: Buffer) {
  const meta = await sharp(bytes).metadata();
  return {
    format: meta.format,
    width: meta.width,
    height: meta.height,
    frames: meta.pages ?? 1,
  };
}

interface Session {
  userId: string;
  cookie: string;
  csrfToken: string;
}

describe("Resized image variants (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let storage: InMemoryImageStorage;
  let owner: Session;
  let stranger: Session;
  let projectSlug: string;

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
      .send({ name: "Variant World" })
      .expect(201);
    projectSlug = res.body.slug;
  });

  async function signIn(email: string): Promise<Session> {
    const auth = await createAuthenticatedUser(prisma, module, { email });
    return {
      userId: auth.user.id,
      cookie: auth.cookie,
      csrfToken: auth.csrfToken,
    };
  }

  function upload(file: Buffer) {
    return request(app.getHttpServer())
      .post(`/v1/projects/${projectSlug}/images`)
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .attach("file", file, {
        filename: "picture",
        contentType: "application/octet-stream",
      });
  }

  async function uploaded(file: Buffer): Promise<string> {
    return (await upload(file).expect(201)).body.id as string;
  }

  function fetchImage(id: string, query = "") {
    return request(app.getHttpServer())
      .get(`/v1/images/${id}${query}`)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      });
  }

  /** Publishes the world, with its images in a gallery the public sees. */
  async function makePublic() {
    const { id: projectId } = await prisma.project.findUniqueOrThrow({
      where: { slug: projectSlug },
    });
    const images = await prisma.image.findMany({
      where: { projectId, galleries: { none: {} } },
      select: { id: true },
    });
    for (const image of images) {
      await showImageInGallery(prisma, projectId, image.id);
    }
    await request(app.getHttpServer())
      .patch(`/v1/projects/${projectSlug}`)
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .send({ visibility: "PUBLIC" })
      .expect(200);
  }

  async function storageKeyOf(id: string): Promise<string> {
    return (await prisma.image.findUniqueOrThrow({ where: { id } })).storageKey;
  }

  /**
   * An image's variant rows, each with its stored object decoded. Also checks
   * what every variant must satisfy: its key sits beside the original's, and
   * its recorded size and type match the stored object.
   */
  async function storedVariants(id: string) {
    const key = await storageKeyOf(id);
    const rows = await prisma.imageVariant.findMany({
      where: { imageId: id },
      orderBy: { width: "asc" },
    });
    return Promise.all(
      rows.map(async (row) => {
        const object = storage.objects.get(row.storageKey);
        expect(object).toBeDefined();
        expect(row.storageKey).toBe(`${key}@w${row.width}.webp`);
        expect(row.byteSize).toBe(object!.body.byteLength);
        expect(object!.contentType).toBe("image/webp");
        return { variant: row.width, ...(await decoded(object!.body)) };
      }),
    );
  }

  describe("generation at upload", () => {
    it("stores WebP copies 160, 640, and 1600 pixels wide beside the unchanged original", async () => {
      const original = await png(2000, 1000);
      const id = await uploaded(original);

      expect(await storedVariants(id)).toEqual([
        { variant: 160, format: "webp", width: 160, height: 80, frames: 1 },
        { variant: 640, format: "webp", width: 640, height: 320, frames: 1 },
        {
          variant: 1600,
          format: "webp",
          width: 1600,
          height: 800,
          frames: 1,
        },
      ]);
      expect(storage.objects.get(await storageKeyOf(id))).toEqual({
        body: original,
        contentType: "image/png",
      });
      expect(storage.objects.size).toBe(4);
    });

    it("never upscales: widths at or above the original's are left to the original", async () => {
      const exactly640 = await uploaded(await png(640, 480));
      const tiny = await uploaded(await png(120, 90));

      expect(await storedVariants(exactly640)).toEqual([
        { variant: 160, format: "webp", width: 160, height: 120, frames: 1 },
      ]);
      expect(await storedVariants(tiny)).toEqual([]);
    });

    it("turns an EXIF-rotated photo upright in its variants", async () => {
      // Stored 400 wide and 200 high; orientation 6 shows it rotated a
      // quarter turn, 200 wide and 400 high.
      const sideways = await sharp({
        create: { width: 400, height: 200, channels: 3, background: "#884422" },
      })
        .jpeg()
        .withMetadata({ orientation: 6 })
        .toBuffer();

      const res = await upload(sideways).expect(201);

      expect(res.body).toMatchObject({ width: 200, height: 400 });
      expect(await storedVariants(res.body.id)).toEqual([
        { variant: 160, format: "webp", width: 160, height: 320, frames: 1 },
      ]);
    });

    it("gives an animated GIF only a still 160 thumbnail and keeps the animation in the original", async () => {
      const frame = (background: string) =>
        sharp({
          create: { width: 2000, height: 1000, channels: 3, background },
        })
          .png()
          .toBuffer();
      const animation = await sharp([await frame("red"), await frame("blue")], {
        join: { animated: true },
      })
        .gif()
        .toBuffer();
      expect((await decoded(animation)).frames).toBe(2);

      const id = await uploaded(animation);

      expect(await storedVariants(id)).toEqual([
        { variant: 160, format: "webp", width: 160, height: 80, frames: 1 },
      ]);
      const large = await fetchImage(id, "?w=640")
        .set("Cookie", owner.cookie)
        .expect(200);
      expect(large.headers["content-type"]).toBe("image/gif");
      expect(large.body).toEqual(animation);
    });

    it("refuses an image of more than 50 megapixels and stores nothing", async () => {
      // A flat colour compresses to a small file however large it is, the
      // shape of a decompression bomb.
      const bomb = await png(10_000, 5_001);
      expect(bomb.byteLength).toBeLessThan(8 * 1024 * 1024);

      const res = await upload(bomb).expect(413);

      expect(res.body.message).toBe("Images can be at most 50 megapixels.");
      expect(await prisma.image.count()).toBe(0);
      expect(storage.objects.size).toBe(0);
    });

    it("refuses an image whose header is valid but whose data is cut off", async () => {
      const whole = await sharp({
        create: {
          width: 300,
          height: 200,
          channels: 3,
          background: "#000000",
          noise: { type: "gaussian", mean: 128, sigma: 40 },
        },
      })
        .png()
        .toBuffer();

      const res = await upload(whole.subarray(0, 200)).expect(415);

      expect(res.body.message).toBe(
        "This image could not be read. It may be damaged or incomplete.",
      );
      expect(await prisma.image.count()).toBe(0);
      expect(storage.objects.size).toBe(0);
    });

    it("deletes the original and every variant written when storing a later variant fails", async () => {
      const put = storage.put.bind(storage);
      vi.spyOn(storage, "put").mockImplementation(async (key, body, type) => {
        if (key.endsWith("@w640.webp")) throw new Error("storage unavailable");
        return put(key, body, type);
      });

      await upload(await png(2000, 1000)).expect(500);

      expect(await prisma.image.count()).toBe(0);
      expect(await prisma.imageVariant.count()).toBe(0);
      expect(storage.objects.size).toBe(0);
    });

    it("gives account images (avatars) variants too", async () => {
      const res = await request(app.getHttpServer())
        .post("/v1/me/images")
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .attach("file", await png(800, 800), {
          filename: "me.png",
          contentType: "image/png",
        })
        .expect(201);

      expect(await storedVariants(res.body.id)).toEqual([
        { variant: 160, format: "webp", width: 160, height: 160, frames: 1 },
        { variant: 640, format: "webp", width: 640, height: 640, frames: 1 },
      ]);
    });
  });

  describe("serving a width", () => {
    it("answers each width with the narrowest variant at least that wide, else the original", async () => {
      const original = await png(1000, 500);
      const id = await uploaded(original);
      await makePublic();

      const thumb = await fetchImage(id, "?w=160").expect(200);
      const medium = await fetchImage(id, "?w=640").expect(200);
      const full = await fetchImage(id, "?w=1600").expect(200);
      const plain = await fetchImage(id).expect(200);

      expect(thumb.headers["content-type"]).toBe("image/webp");
      expect(await decoded(thumb.body)).toMatchObject({ width: 160 });
      expect(thumb.headers["content-length"]).toBe(
        String(thumb.body.byteLength),
      );
      expect(medium.headers["content-type"]).toBe("image/webp");
      expect(await decoded(medium.body)).toMatchObject({ width: 640 });
      // No 1600 variant of a 1000-wide image: the original is the closest.
      expect(full.headers["content-type"]).toBe("image/png");
      expect(full.body).toEqual(original);
      expect(plain.body).toEqual(original);

      expect(thumb.headers.etag).toBe(`"${id}@w160"`);
      expect(medium.headers.etag).toBe(`"${id}@w640"`);
      expect(full.headers.etag).toBe(`"${id}"`);
      expect(plain.headers.etag).toBe(`"${id}"`);
      for (const res of [thumb, medium, full]) {
        expect(res.headers["cache-control"]).toBe(
          "public, max-age=300, s-maxage=86400, must-revalidate",
        );
      }
    });

    it("revalidates each width against its own ETag", async () => {
      const id = await uploaded(await png(1000, 500));
      await makePublic();

      await fetchImage(id, "?w=160")
        .set("If-None-Match", `"${id}@w160"`)
        .expect(304);
      const other = await fetchImage(id, "?w=160")
        .set("If-None-Match", `"${id}"`)
        .expect(200);
      expect(other.headers["content-type"]).toBe("image/webp");
    });

    it.each([
      ["?w=100"],
      ["?w=abc"],
      ["?w="],
      ["?w=160.0"],
      ["?w=0640"],
      ["?w=160&w=640"],
      ["?w=640&size=large"],
      ["?size=large"],
      ["?W=640"],
    ])(
      "answers %s with an uncacheable 400, since a purge would never reach it",
      async (query) => {
        const id = await uploaded(await png(1000, 500));
        await makePublic();

        const res = await fetchImage(id, query).expect(400);
        expect(JSON.parse(res.body.toString()).message).toBe(
          "The only query an image address takes is w=160, w=640, w=1600.",
        );
        expect(res.headers["cache-control"]).toBe("no-store");
      },
    );

    it("keeps a private image's variants from anyone but the owner", async () => {
      const id = await uploaded(await png(1000, 500));

      await fetchImage(id, "?w=160").expect(404);
      await fetchImage(id, "?w=160").set("Cookie", stranger.cookie).expect(404);
      // An invalid width does not reveal that the image exists either.
      await fetchImage(id, "?w=100").expect(404);
      const own = await fetchImage(id, "?w=160")
        .set("Cookie", owner.cookie)
        .expect(200);
      expect(own.headers["cache-control"]).toBe(
        "private, max-age=300, must-revalidate",
      );
    });
  });

  describe("storage and deletion", () => {
    it("counts only the original's bytes toward the owner's storage", async () => {
      const original = await png(2000, 1000);
      await uploaded(original);
      expect(storage.objects.size).toBe(4);

      const billing = await request(app.getHttpServer())
        .get("/v1/billing/me")
        .set("Cookie", owner.cookie)
        .expect(200);

      expect(billing.body.imageStorage.usedBytes).toBe(original.byteLength);
    });

    it("sweeps an unused image's variants with its original", async () => {
      await uploaded(await png(2000, 1000));
      expect(storage.objects.size).toBe(4);

      const later = new Date(Date.now() + SWEEP_GRACE_MS + 60_000);
      await module.get(ImageSweepService).sweep(later);

      expect(storage.objects.size).toBe(0);
      expect(await prisma.imageVariant.count()).toBe(0);
    });

    it("deletes variants with their project", async () => {
      await uploaded(await png(2000, 1000));
      await uploaded(await png(700, 300));
      expect(storage.objects.size).toBe(7);

      await request(app.getHttpServer())
        .delete(`/v1/projects/${projectSlug}`)
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .expect(204);

      expect(storage.objects.size).toBe(0);
    });
  });

  describe("backfill of images uploaded before variants", () => {
    /** An image row and object as an upload before this release left them. */
    async function legacyImage(file: Buffer, width: number, height: number) {
      const project = await prisma.project.findUniqueOrThrow({
        where: { slug: projectSlug },
      });
      const storageKey = `test/projects/${project.id}/images/legacy-${width}`;
      await storage.put(storageKey, file, "image/png");
      return prisma.image.create({
        data: {
          projectId: project.id,
          storageKey,
          contentType: "image/png",
          byteSize: file.byteLength,
          width,
          height,
        },
      });
    }

    it("generates the missing variants once and changes nothing when run again", async () => {
      const large = await legacyImage(await png(2000, 1000), 2000, 1000);
      const small = await legacyImage(await png(100, 50), 100, 50);
      await uploaded(await png(700, 300));
      const before = new Map(storage.objects);

      const first = await backfillImageVariants(prisma, storage);

      expect(first).toEqual({ generated: 2, failed: [] });
      expect(await storedVariants(large.id)).toEqual([
        { variant: 160, format: "webp", width: 160, height: 80, frames: 1 },
        { variant: 640, format: "webp", width: 640, height: 320, frames: 1 },
        {
          variant: 1600,
          format: "webp",
          width: 1600,
          height: 800,
          frames: 1,
        },
      ]);
      expect(await storedVariants(small.id)).toEqual([]);
      const marked = await prisma.image.findMany({
        where: { id: { in: [large.id, small.id] } },
        select: { variantsGeneratedAt: true },
      });
      expect(marked.every((i) => i.variantsGeneratedAt !== null)).toBe(true);
      // The image uploaded with variants was not touched.
      for (const [key, object] of before) {
        expect(storage.objects.get(key)).toBe(object);
      }
      expect(storage.objects.size).toBe(before.size + 3);

      const afterFirst = new Map(storage.objects);
      const put = vi.spyOn(storage, "put");

      const second = await backfillImageVariants(prisma, storage);

      expect(second).toEqual({ generated: 0, failed: [] });
      expect(put).not.toHaveBeenCalled();
      expect(storage.objects).toEqual(afterFirst);
      expect(await prisma.imageVariant.count()).toBe(3 + 2);
    });

    it("stores the fingerprint of each variant it writes", async () => {
      const image = await legacyImage(await png(2000, 1000), 2000, 1000);

      await backfillImageVariants(prisma, storage);

      const rows = await prisma.imageVariant.findMany({
        where: { imageId: image.id },
        orderBy: { width: "asc" },
      });
      expect(rows.map((row) => [row.width, row.sha256])).toEqual(
        rows.map((row) => [
          row.width,
          createHash("sha256")
            .update(storage.objects.get(row.storageKey)!.body)
            .digest("hex"),
        ]),
      );
      expect(rows.map((row) => row.width)).toEqual([160, 640, 1600]);
    });

    it("reports an image whose original is missing and retries it on the next run", async () => {
      const image = await legacyImage(await png(2000, 1000), 2000, 1000);
      storage.objects.delete(image.storageKey);
      const failures: string[] = [];

      const result = await backfillImageVariants(prisma, storage, (id) =>
        failures.push(id),
      );

      expect(result).toEqual({
        generated: 0,
        failed: [
          { imageId: image.id, reason: `no object at ${image.storageKey}` },
        ],
      });
      expect(failures).toEqual([image.id]);
      expect(
        (await prisma.image.findUniqueOrThrow({ where: { id: image.id } }))
          .variantsGeneratedAt,
      ).toBeNull();
      expect(storage.objects.size).toBe(0);
    });

    it("serves the original for a width until the backfill has run, then the variant", async () => {
      const image = await legacyImage(await png(2000, 1000), 2000, 1000);
      await makePublic();

      const pending = await fetchImage(image.id, "?w=160").expect(200);
      expect(pending.headers["content-type"]).toBe("image/png");
      expect(pending.headers.etag).toBe(`"${image.id}"`);

      await backfillImageVariants(prisma, storage);

      const ready = await fetchImage(image.id, "?w=160")
        .set("If-None-Match", pending.headers.etag as string)
        .expect(200);
      expect(ready.headers["content-type"]).toBe("image/webp");
      expect(await decoded(ready.body)).toMatchObject({ width: 160 });
    });
  });
});
