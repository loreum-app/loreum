import path from "path";
import { config } from "dotenv";
import request from "supertest";
import sharp from "sharp";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { R2ImageStorage, r2SettingsFromEnv } from "./image-storage";
import { ImageSweepService, SWEEP_GRACE_MS } from "./image-sweep.service";

// Runs against the real bucket when R2 credentials are configured (locally
// from apps/api/.env); CI has none, so it is skipped there. Everything it
// writes goes under "test/" and is deleted again.
config({ path: path.resolve(__dirname, "../../.env"), quiet: true });
const configured = Boolean(
  process.env.R2_ENDPOINT &&
  process.env.R2_ACCESS_KEY_ID &&
  process.env.R2_SECRET_ACCESS_KEY &&
  process.env.R2_BUCKET,
);

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

describe.skipIf(!configured)("Images in Cloudflare R2 (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let storage: R2ImageStorage;
  const written: string[] = [];

  beforeAll(async () => {
    storage = new R2ImageStorage({
      ...r2SettingsFromEnv(process.env),
      keyPrefix: "test/",
    });
    ({ app, prisma, module } = await createTestApp({ imageStorage: storage }));
    await cleanDatabase(prisma);
  });

  afterAll(async () => {
    for (const key of written) await storage.delete(key);
    await cleanDatabase(prisma);
    await app.close();
  });

  it("uploads to the bucket, serves the bytes back, and deletes them when swept", async () => {
    const auth = await createAuthenticatedUser(prisma, module);
    const project = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .send({ name: "R2 World", visibility: "PUBLIC" })
      .expect(201);

    const uploaded = await request(app.getHttpServer())
      .post(`/v1/projects/${project.body.slug}/images`)
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
      .expect(201);
    const { storageKey } = await prisma.image.findUniqueOrThrow({
      where: { id: uploaded.body.id },
    });
    written.push(storageKey);
    expect(storageKey.startsWith("test/projects/")).toBe(true);

    // The owner opens it: an image nothing uses yet isn't public.
    const served = await request(app.getHttpServer())
      .get(`/v1/images/${uploaded.body.id}`)
      .set("Cookie", auth.cookie)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(served.body).toEqual(PNG);

    const later = new Date(Date.now() + SWEEP_GRACE_MS + 60_000);
    await expect(module.get(ImageSweepService).sweep(later)).resolves.toEqual([
      uploaded.body.id,
    ]);
    expect(await storage.get(storageKey)).toBeNull();
  });

  it("stores resized variants in the bucket, serves one by width, and sweeps them with the original", async () => {
    const auth = await createAuthenticatedUser(prisma, module, {
      email: "variants@example.com",
    });
    const project = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .send({ name: "R2 Variant World", visibility: "PUBLIC" })
      .expect(201);
    const large = await sharp({
      create: { width: 2000, height: 1000, channels: 3, background: "#336699" },
    })
      .png()
      .toBuffer();

    const uploaded = await request(app.getHttpServer())
      .post(`/v1/projects/${project.body.slug}/images`)
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .attach("file", large, { filename: "l.png", contentType: "image/png" })
      .expect(201);
    const { storageKey } = await prisma.image.findUniqueOrThrow({
      where: { id: uploaded.body.id },
    });
    const variantKeys = [160, 640, 1600].map((w) => `${storageKey}@w${w}.webp`);
    written.push(storageKey, ...variantKeys);
    for (const key of variantKeys) {
      expect(await storage.get(key)).not.toBeNull();
    }

    const served = await request(app.getHttpServer())
      .get(`/v1/images/${uploaded.body.id}?w=160`)
      .set("Cookie", auth.cookie)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(served.headers["content-type"]).toBe("image/webp");
    expect((await sharp(served.body as Buffer).metadata()).width).toBe(160);

    const later = new Date(Date.now() + SWEEP_GRACE_MS + 60_000);
    await expect(module.get(ImageSweepService).sweep(later)).resolves.toEqual([
      uploaded.body.id,
    ]);
    for (const key of [storageKey, ...variantKeys]) {
      expect(await storage.get(key)).toBeNull();
    }
  });
});
