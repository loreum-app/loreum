import { createHash } from "crypto";
import {
  afterAll,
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
import { removeStoredImageMetadata } from "./metadata-cleanup";

const sha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

/** A photo as a phone saves it, with the place it was taken. */
const photo = () =>
  sharp({
    create: { width: 300, height: 200, channels: 3, background: "#3366cc" },
  })
    .jpeg()
    .withExif({
      IFD0: { Model: "zqcamera" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 3230/100" },
    })
    .toBuffer();
const plain = () =>
  sharp({
    create: { width: 30, height: 20, channels: 3, background: "#cc3333" },
  })
    .png()
    .toBuffer();

describe("Metadata of uploaded images (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let storage: InMemoryImageStorage;
  let session: { cookie: string; csrfToken: string };
  const purge = vi.fn(async () => {});

  beforeAll(async () => {
    const created = await createTestApp();
    ({ app, prisma, module } = created);
    storage = created.imageStorage as InMemoryImageStorage;
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    storage.objects.clear();
    purge.mockReset();
    session = await createAuthenticatedUser(prisma, module);
    await send("post", "/projects").send({ name: "Atlas" }).expect(201);
  });

  const send = (method: "get" | "post", path: string) =>
    request(app.getHttpServer())
      [method](`/v1${path}`)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);

  async function upload(file: Buffer): Promise<string> {
    const res = await send("post", "/projects/atlas/images")
      .attach("file", file, "picture")
      .expect(201);
    return res.body.id as string;
  }

  /** An image as a release that kept metadata stored it. */
  async function storedAsSent(file: Buffer): Promise<string> {
    const id = await upload(file);
    const { storageKey, contentType } = await prisma.image.update({
      where: { id },
      data: {
        metadataRemovedAt: null,
        byteSize: file.length,
        sha256: sha256(file),
      },
    });
    await storage.put(storageKey, file, contentType);
    return id;
  }

  const row = (id: string) => prisma.image.findUniqueOrThrow({ where: { id } });
  const served = async (id: string) => {
    const res = await send("get", `/images/${id}`).expect(200);
    return { body: res.body as Buffer, etag: res.headers.etag as string };
  };
  const clean = () =>
    removeStoredImageMetadata(prisma, storage, purge, () => {});

  it("is removed at upload, and the stored size and fingerprint are the kept file's", async () => {
    const id = await upload(await photo());

    const { body, etag } = await served(id);
    const image = await row(id);

    expect(body.includes("zqcamera")).toBe(false);
    expect((await sharp(body).metadata()).exif).toBeUndefined();
    expect(etag).toBe(`"${id}"`);
    expect({
      byteSize: image.byteSize,
      sha256: image.sha256,
      done: image.metadataRemovedAt !== null,
    }).toEqual({ byteSize: body.length, sha256: sha256(body), done: true });
  });

  it("is removed from images stored before, whose others keep their files", async () => {
    const withPlace = await storedAsSent(await photo());
    const without = await storedAsSent(await plain());
    const before = {
      withPlace: await row(withPlace),
      without: await row(without),
    };
    const objects = storage.objects.size;

    const first = await clean();
    const again = await clean();

    expect(first).toEqual({ cleaned: 1, alreadyClean: 1, failed: [] });
    expect(again).toEqual({ cleaned: 0, alreadyClean: 0, failed: [] });
    expect(purge.mock.calls).toEqual([[[withPlace]]]);
    const { body, etag } = await served(withPlace);
    const image = await row(withPlace);
    expect(body.includes("zqcamera")).toBe(false);
    expect(etag).toBe(`"${withPlace}@clean"`);
    expect([image.byteSize, image.sha256]).toEqual([body.length, sha256(body)]);
    expect(storage.objects.has(before.withPlace.storageKey)).toBe(false);
    expect(storage.objects.size).toBe(objects);
    expect(await served(without)).toEqual({
      body: await plain(),
      etag: `"${without}"`,
    });
    expect((await row(without)).storageKey).toBe(before.without.storageKey);
  });

  it("gives an export the ETag that the image is served with", async () => {
    const id = await storedAsSent(await photo());
    await clean();

    const res = await send("get", "/projects/atlas/export").expect(200);

    expect(res.body.images[0].files[0]).toMatchObject({
      variant: "original",
      etag: (await served(id)).etag,
      sha256: (await row(id)).sha256,
    });
  });

  it("is removed by the next run when a file couldn't be read, deleted, or purged", async () => {
    const id = await storedAsSent(await photo());
    const { storageKey } = await row(id);
    const file = storage.objects.get(storageKey)!;

    storage.objects.delete(storageKey);
    const unread = await clean();
    storage.objects.set(storageKey, file);
    vi.spyOn(storage, "delete").mockRejectedValueOnce(
      new Error("storage down"),
    );
    const undeleted = await clean();
    purge.mockRejectedValueOnce(new Error("edge down"));
    const unpurged = await clean();
    const done = await clean();

    const failed = (reason: string) => ({
      cleaned: 0,
      alreadyClean: 0,
      failed: [{ imageId: id, reason }],
    });
    expect([unread, undeleted, unpurged, done]).toEqual([
      failed(`no object at ${storageKey}`),
      failed("storage down"),
      failed("edge down"),
      { cleaned: 1, alreadyClean: 0, failed: [] },
    ]);
    expect(storage.objects.has(storageKey)).toBe(false);
    expect((await served(id)).body.includes("zqcamera")).toBe(false);
  });

  it("leaves no file behind for an image deleted while it is read", async () => {
    const id = await storedAsSent(await photo());
    const { storageKey } = await row(id);
    const get = storage.get.bind(storage);
    vi.spyOn(storage, "get").mockImplementationOnce(async (key) => {
      const body = await get(key);
      await prisma.image.delete({ where: { id } });
      return body;
    });

    expect(await clean()).toEqual({ cleaned: 0, alreadyClean: 0, failed: [] });

    expect(
      [...storage.objects.keys()].filter(
        (key) =>
          key.startsWith(storageKey) &&
          key !== storageKey &&
          !key.includes("@w"),
      ),
    ).toEqual([]);
  });
});
