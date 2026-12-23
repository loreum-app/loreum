import { createHash } from "crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import request from "supertest";
import sharp from "sharp";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { backfillImageSha256 } from "./sha256-backfill";

/** The SHA-256 of bytes in lowercase hex, computed here as a reference. */
const sha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

function png(width: number, height: number, background = "#3366cc") {
  return sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer();
}

interface ExportedFile {
  variant: string;
  sha256: string | null;
}

describe("Image file fingerprints (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let storage: InMemoryImageStorage;
  let session: { cookie: string; csrfToken: string };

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
    const auth = await createAuthenticatedUser(prisma, module, {
      email: "owner@example.com",
    });
    session = { cookie: auth.cookie, csrfToken: auth.csrfToken };
    await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken)
      .send({ name: "Print World" })
      .expect(201);
  });

  async function upload(file: Buffer, filename = "picture.png") {
    const res = await request(app.getHttpServer())
      .post("/v1/projects/print-world/images")
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken)
      .attach("file", file, {
        filename,
        contentType: "application/octet-stream",
      })
      .expect(201);
    return res.body.id as string;
  }

  function exportOf(headers: Record<string, string> = {}) {
    return request(app.getHttpServer())
      .get("/v1/projects/print-world/export")
      .set("Cookie", session.cookie)
      .set(headers);
  }

  /** Each exported image's files as `variant: sha256`, by image id. */
  function fingerprintsIn(body: {
    images: { id: string; files: ExportedFile[] }[];
  }) {
    return new Map(
      body.images.map((image) => [
        image.id,
        Object.fromEntries(image.files.map((f) => [f.variant, f.sha256])),
      ]),
    );
  }

  /** The reference SHA-256 of every stored file of an image, by variant. */
  async function storedFingerprints(imageId: string) {
    const image = await prisma.image.findUniqueOrThrow({
      where: { id: imageId },
      include: { variants: { orderBy: { width: "asc" } } },
    });
    const of = (key: string) => sha256(storage.objects.get(key)!.body);
    return {
      original: of(image.storageKey),
      ...Object.fromEntries(
        image.variants.map((v) => [`w${v.width}`, of(v.storageKey)]),
      ),
    };
  }

  /** An image row and its files as a release before fingerprints left them. */
  async function unfingerprinted(file: Buffer, name: string) {
    const id = await upload(file, `${name}.png`);
    await prisma.image.update({ where: { id }, data: { sha256: null } });
    await prisma.imageVariant.updateMany({
      where: { imageId: id },
      data: { sha256: null },
    });
    return id;
  }

  it("gives the same bytes uploaded twice the same fingerprint on both images' files", async () => {
    const file = await png(2000, 1000);
    const first = await upload(file);
    const second = await upload(file);

    const res = await exportOf().expect(200);

    const exported = fingerprintsIn(res.body);
    // A PNG is stored as uploaded, so the original's fingerprint is the
    // upload's; the variants' come from the stored WebP files.
    const expected = await storedFingerprints(first);
    expect(Object.keys(expected)).toEqual([
      "original",
      "w160",
      "w640",
      "w1600",
    ]);
    expect(expected.original).toBe(sha256(file));
    expect(exported.get(first)).toEqual(expected);
    expect(exported.get(second)).toEqual(expected);
    expect(await storedFingerprints(second)).toEqual(expected);
  });

  it("gives different bytes different fingerprints", async () => {
    const red = await upload(await png(100, 50, "#cc3333"));
    const blue = await upload(await png(100, 50, "#3333cc"));

    const res = await exportOf().expect(200);

    const exported = fingerprintsIn(res.body);
    expect(exported.get(red)).toEqual(await storedFingerprints(red));
    expect(exported.get(blue)).toEqual(await storedFingerprints(blue));
    expect(exported.get(red)!.original).not.toBe(exported.get(blue)!.original);
  });

  it("fingerprints an uploaded SVG's stored PNG, not the SVG text", async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="3" height="2"><rect width="3" height="2" fill="red"/></svg>',
    );

    const id = await upload(svg, "emblem.svg");

    const image = await prisma.image.findUniqueOrThrow({ where: { id } });
    const stored = storage.objects.get(image.storageKey)!;
    expect(stored.contentType).toBe("image/png");
    expect(image.sha256).toBe(sha256(stored.body));
    expect(image.sha256).not.toBe(sha256(svg));
  });

  it("lists the same fingerprints when image links are renewed", async () => {
    const id = await upload(await png(700, 300));

    const res = await request(app.getHttpServer())
      .post("/v1/projects/print-world/export/image-links")
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken)
      .send({ imageIds: [id] })
      .expect(200);

    expect(fingerprintsIn(res.body).get(id)).toEqual(
      await storedFingerprints(id),
    );
  });

  describe("backfill of files stored before fingerprints", () => {
    it("lists null for a file until the backfill stores its fingerprint", async () => {
      const id = await unfingerprinted(await png(700, 300), "legacy");

      const before = await exportOf().expect(200);
      expect(fingerprintsIn(before.body).get(id)).toEqual({
        original: null,
        w160: null,
        w640: null,
      });

      await backfillImageSha256(prisma, storage);

      const after = await prisma.image.findUniqueOrThrow({
        where: { id },
        include: { variants: { orderBy: { width: "asc" } } },
      });
      expect({
        original: after.sha256,
        ...Object.fromEntries(
          after.variants.map((v) => [`w${v.width}`, v.sha256]),
        ),
      }).toEqual(await storedFingerprints(id));
    });

    it("stores every missing fingerprint once and changes nothing when run again", async () => {
      const legacy = [
        await unfingerprinted(await png(2000, 1000), "large"),
        await unfingerprinted(await png(100, 50), "small"),
      ];
      const current = await upload(await png(700, 300, "#33cc33"));
      const currentBefore = await storedFingerprints(current);

      const first = await backfillImageSha256(prisma, storage);

      // 4 files of the large image and the small image's original.
      expect(first).toEqual({ fingerprinted: 5, failed: [] });
      for (const id of [...legacy, current]) {
        const row = await prisma.image.findUniqueOrThrow({
          where: { id },
          include: { variants: { orderBy: { width: "asc" } } },
        });
        expect({
          original: row.sha256,
          ...Object.fromEntries(
            row.variants.map((v) => [`w${v.width}`, v.sha256]),
          ),
        }).toEqual(await storedFingerprints(id));
      }
      expect(await storedFingerprints(current)).toEqual(currentBefore);

      const get = vi.spyOn(storage, "get");
      const update = vi.spyOn(prisma.image, "updateMany");

      const second = await backfillImageSha256(prisma, storage);

      expect(second).toEqual({ fingerprinted: 0, failed: [] });
      expect(get).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });

    it("reports a file whose object is missing, keeps it null, and stores it on a later run", async () => {
      const id = await unfingerprinted(await png(100, 50), "lost");
      const { storageKey } = await prisma.image.findUniqueOrThrow({
        where: { id },
      });
      const saved = storage.objects.get(storageKey)!;
      storage.objects.delete(storageKey);
      const failures: string[] = [];

      const result = await backfillImageSha256(prisma, storage, (key) =>
        failures.push(key),
      );

      expect(result).toEqual({
        fingerprinted: 0,
        failed: [{ storageKey, reason: `no object at ${storageKey}` }],
      });
      expect(failures).toEqual([storageKey]);
      expect(
        (await prisma.image.findUniqueOrThrow({ where: { id } })).sha256,
      ).toBeNull();

      storage.objects.set(storageKey, saved);
      const retry = await backfillImageSha256(prisma, storage);

      expect(retry).toEqual({ fingerprinted: 1, failed: [] });
      expect(
        (await prisma.image.findUniqueOrThrow({ where: { id } })).sha256,
      ).toBe(sha256(saved.body));
    });

    it("skips an image deleted while the backfill reads it", async () => {
      const id = await unfingerprinted(await png(100, 50), "gone");
      const { storageKey } = await prisma.image.findUniqueOrThrow({
        where: { id },
      });
      // As the sweep would: the row and object go between the batch read
      // and the file read.
      vi.spyOn(storage, "get").mockImplementationOnce(async () => {
        await prisma.image.delete({ where: { id } });
        storage.objects.delete(storageKey);
        return null;
      });

      const result = await backfillImageSha256(prisma, storage);

      expect(result).toEqual({ fingerprinted: 0, failed: [] });
    });

    it("answers a conditional export with 200 once the backfill stores fingerprints", async () => {
      await unfingerprinted(await png(700, 300), "legacy");
      const before = await exportOf().expect(200);
      const etag = before.headers.etag as string;
      await exportOf({ "If-None-Match": etag })
        .query({ since: before.body.cursor })
        .expect(304);

      await backfillImageSha256(prisma, storage);

      const after = await exportOf({ "If-None-Match": etag })
        .query({ since: before.body.cursor })
        .expect(200);
      expect(after.headers.etag).not.toBe(etag);
    });
  });

  it("keeps the export's existing etag for each file", async () => {
    const id = await upload(await png(700, 300));

    const res = await exportOf().expect(200);

    expect(
      res.body.images[0].files.map((f: { etag: string }) => f.etag),
    ).toEqual([`"${id}"`, `"${id}@w160"`, `"${id}@w640"`]);
  });
});
