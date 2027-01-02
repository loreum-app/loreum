import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const FREE_LIMIT = 250 * MB;

// A 3 x 2 PNG, 77 bytes.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

describe("Image storage quota (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let storage: InMemoryImageStorage;
  let userId: string;
  let cookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let projectId: string;

  beforeAll(async () => {
    const created = await createTestApp();
    ({ app, prisma, module } = created);
    storage = created.imageStorage as InMemoryImageStorage;
  });

  afterAll(async () => {
    delete process.env.BILLING_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    delete process.env.BILLING_ENABLED;
    await cleanDatabase(prisma);
    storage.objects.clear();
    const auth = await createAuthenticatedUser(prisma, module);
    userId = auth.user.id;
    cookie = auth.cookie;
    csrfToken = auth.csrfToken;
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Quota World" })
      .expect(201);
    projectSlug = res.body.slug;
    projectId = res.body.id;
  });

  function upload() {
    return request(app.getHttpServer())
      .post(`/v1/projects/${projectSlug}/images`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken)
      .attach("file", PNG, { filename: "p.png", contentType: "image/png" });
  }

  /** Records stored images of the given total size without uploading them. */
  async function alreadyStored(bytes: number) {
    await prisma.image.create({
      data: {
        projectId,
        storageKey: `test/existing-${bytes}-${Date.now()}`,
        contentType: "image/png",
        byteSize: bytes,
        width: 1,
        height: 1,
      },
    });
  }

  async function storageSummary() {
    const res = await request(app.getHttpServer())
      .get("/v1/billing/me")
      .set("Cookie", cookie)
      .expect(200);
    return res.body.imageStorage as {
      usedBytes: number;
      limitBytes: number;
      source: string;
    };
  }

  async function subscribe(
    plan: "FREE" | "PRO" | "TEAM",
    extra: { seats?: number; addonStorageBytes?: number } = {},
  ) {
    await prisma.subscription.create({
      data: {
        userId,
        plan,
        status: "ACTIVE",
        seats: extra.seats ?? 1,
        addonStorageBytes: BigInt(extra.addonStorageBytes ?? 0),
      },
    });
  }

  it("refuses an upload that would pass the limit, before writing to storage", async () => {
    await alreadyStored(FREE_LIMIT - 50);

    const res = await upload().expect(413);

    expect(res.body.message).toBe(
      "Image storage is full: 250 MB of 250 MB used, and this image is 1 KB. Plans with more storage are not available yet. Images you remove keep counting while your history can restore them.",
    );
    expect(storage.objects.size).toBe(0);
    expect(await prisma.image.count()).toBe(1);
  });

  it("accepts an upload that exactly fills the limit", async () => {
    await alreadyStored(FREE_LIMIT - PNG.byteLength);

    await upload().expect(201);

    expect(await storageSummary()).toEqual({
      usedBytes: FREE_LIMIT,
      limitBytes: FREE_LIMIT,
      source: "plan",
    });
  });

  it("lets only one of two concurrent uploads take the last space", async () => {
    await alreadyStored(FREE_LIMIT - PNG.byteLength);

    const statuses = (await Promise.all([upload(), upload()]))
      .map((res) => res.status)
      .sort();

    expect(statuses).toEqual([201, 413]);
    expect(storage.objects.size).toBe(1);
    expect((await storageSummary()).usedBytes).toBe(FREE_LIMIT);
  });

  it("counts images in every project the account owns, including ones waiting for the sweep", async () => {
    await alreadyStored(10 * MB);
    const other = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Second World" })
      .expect(201);
    await prisma.image.create({
      data: {
        projectId: other.body.id,
        storageKey: "test/second-world",
        contentType: "image/png",
        byteSize: 5 * MB,
        width: 1,
        height: 1,
      },
    });

    expect((await storageSummary()).usedBytes).toBe(15 * MB);
  });

  it("applies the Free allowance while billing is off, whatever the plan", async () => {
    await subscribe("TEAM", { seats: 3, addonStorageBytes: 20 * GB });
    await alreadyStored(FREE_LIMIT - 50);

    await upload().expect(413);
    expect(await storageSummary()).toEqual({
      usedBytes: FREE_LIMIT - 50,
      limitBytes: FREE_LIMIT,
      source: "plan",
    });
  });

  it("raises the limit for an account with an admin override", async () => {
    await alreadyStored(FREE_LIMIT - 50);
    await prisma.user.update({
      where: { id: userId },
      data: { imageStorageOverrideBytes: BigInt(1 * GB) },
    });

    await upload().expect(201);
    expect(await storageSummary()).toEqual({
      usedBytes: FREE_LIMIT - 50 + PNG.byteLength,
      limitBytes: 1 * GB,
      source: "override",
    });
  });

  describe("with billing on", () => {
    beforeEach(() => {
      process.env.BILLING_ENABLED = "true";
    });

    it("gives Pro 10 GB plus its add-on storage", async () => {
      await subscribe("PRO", { addonStorageBytes: 10 * GB });
      expect((await storageSummary()).limitBytes).toBe(20 * GB);
    });

    it("gives Team 25 GB per seat plus add-ons", async () => {
      await subscribe("TEAM", { seats: 2, addonStorageBytes: 10 * GB });
      expect((await storageSummary()).limitBytes).toBe(60 * GB);
    });

    it("ignores add-on storage on the Free plan", async () => {
      await subscribe("FREE", { addonStorageBytes: 10 * GB });
      expect((await storageSummary()).limitBytes).toBe(FREE_LIMIT);
    });

    it("tells a Free account to upgrade to Pro when it is full", async () => {
      await alreadyStored(FREE_LIMIT - 50);

      const res = await upload().expect(413);

      expect(res.body.message).toBe(
        "Image storage is full: 250 MB of 250 MB used, and this image is 1 KB. Upgrade to Pro for 10 GB of storage. Images you remove keep counting while your history can restore them.",
      );
    });

    it("gives the larger of an admin's limit and what the account pays for", async () => {
      await prisma.user.update({
        where: { id: userId },
        data: { imageStorageOverrideBytes: BigInt(15 * GB) },
      });
      await subscribe("PRO");
      expect(await storageSummary()).toMatchObject({
        limitBytes: 15 * GB,
        source: "override",
      });

      await prisma.subscription.update({
        where: { userId },
        data: { addonStorageBytes: BigInt(10 * GB) },
      });
      expect(await storageSummary()).toMatchObject({
        limitBytes: 20 * GB,
        source: "plan",
      });
    });
  });
});
