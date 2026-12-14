import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import sharp from "sharp";
import request from "supertest";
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
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { ImageSweepService, SWEEP_GRACE_MS } from "./image-sweep.service";
import { getQueueToken } from "@nestjs/bullmq";
import type { Job, Queue } from "bullmq";
import { LADDER_JOB_OPTIONS } from "../queue/retry-ladder";
import { EdgeCachePurger, PurgeImageCache } from "./edge-cache-purger";

const PURGE_URL =
  "https://api.cloudflare.com/client/v4/zones/zone-1/purge_cache";

type Session = { cookie: string; csrfToken: string };

describe("Edge cache purges (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let png: Buffer;
  let purged: string[][];
  let queued: { name: string; data: PurgeImageCache; opts: unknown }[];
  const saved = {
    zone: process.env.CLOUDFLARE_ZONE_ID,
    token: process.env.CLOUDFLARE_API_TOKEN,
  };

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#3366cc" },
    })
      .png()
      .toBuffer();
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await createAuthenticatedUser(prisma, module);
    process.env.CLOUDFLARE_ZONE_ID = "zone-1";
    process.env.CLOUDFLARE_API_TOKEN = "cf-token";
    purged = [];
    queued = [];
    // Jobs are captured at the queue and run below: workers of other local
    // processes share this Redis and could take them otherwise.
    vi.spyOn(
      app.get<Queue>(getQueueToken("maintenance")),
      "add",
    ).mockImplementation(async (name, data, opts) => {
      queued.push({ name, data: data as PurgeImageCache, opts });
      return {} as Job;
    });
    const realFetch = globalThis.fetch;
    // Cloudflare's purge API, answered here; every other request goes out.
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input) === PURGE_URL) {
        purged.push(JSON.parse(String(init?.body)).files);
        return new Response(JSON.stringify({ success: true }));
      }
      return realFetch(input, init);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [name, value] of [
      ["CLOUDFLARE_ZONE_ID", saved.zone],
      ["CLOUDFLARE_API_TOKEN", saved.token],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const send = (method: "post" | "patch" | "delete" | "put", path: string) =>
    request(app.getHttpServer())
      [method](`/v1${path}`)
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken);

  /** Every URL the image is served at. */
  const urlsOf = (imageId: string) => {
    const url = app.get(AppConfig).imageUrl(imageId);
    return [url, `${url}?w=160`, `${url}?w=640`, `${url}?w=1600`];
  };

  async function world(visibility: "PUBLIC" | "PRIVATE") {
    const res = await send("post", "/projects")
      .send({ name: `${visibility} World`, visibility })
      .expect(201);
    return res.body.slug as string;
  }

  async function imageIn(slug: string) {
    const res = await send("post", `/projects/${slug}/images`)
      .attach("file", png, { filename: "x.png", contentType: "image/png" })
      .expect(201);
    return res.body.id as string;
  }

  async function inGallery(slug: string) {
    await send("post", `/projects/${slug}/entities`)
      .send({ type: "CHARACTER", name: "Leia" })
      .expect(201);
    const imageId = await imageIn(slug);
    await send("post", `/projects/${slug}/entities/leia/images`)
      .send({ imageId })
      .expect(201);
    return imageId;
  }

  /**
   * Runs the purge jobs the change queued, as the maintenance worker would,
   * after checking each was queued on the retry ladder, and returns the URL
   * lists sent to Cloudflare.
   */
  async function purgesQueued(jobs: number) {
    if (jobs > 0) {
      await vi.waitFor(() => expect(queued.length).toBe(jobs));
    } else {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    expect(queued.map(({ name, opts }) => [name, opts])).toEqual(
      queued.map(() => ["purge-image-cache", LADDER_JOB_OPTIONS]),
    );
    for (const job of queued) {
      await app.get(EdgeCachePurger).purge(job.data.imageIds);
    }
    return purged;
  }

  it("serves an image at exactly the URLs a purge covers", async () => {
    const slug = await world("PUBLIC");
    const imageId = await imageIn(slug);
    const origin = new URL(app.get(AppConfig).imageUrl(imageId)).origin;

    const statuses = [];
    for (const url of app.get(EdgeCachePurger).urlsFor([imageId])) {
      const res = await request(app.getHttpServer()).get(
        url.slice(origin.length),
      );
      statuses.push([url.slice(origin.length), res.status]);
    }

    expect(statuses).toEqual([
      [`/v1/images/${imageId}`, 200],
      [`/v1/images/${imageId}?w=160`, 200],
      [`/v1/images/${imageId}?w=640`, 200],
      [`/v1/images/${imageId}?w=1600`, 200],
    ]);
  });

  it("purges a world's images when it goes from public to private", async () => {
    const slug = await world("PUBLIC");
    const imageId = await imageIn(slug);

    await send("patch", `/projects/${slug}`)
      .send({ visibility: "PRIVATE" })
      .expect(200);

    expect(await purgesQueued(1)).toEqual([urlsOf(imageId)]);
  });

  it("purges a world's images when making it public is undone", async () => {
    const slug = await world("PRIVATE");
    const imageId = await imageIn(slug);
    await send("patch", `/projects/${slug}`)
      .send({ visibility: "PUBLIC" })
      .expect(200);
    const madePublic = await prisma.ledgerEntry.findFirstOrThrow({
      where: { targetModel: "Project", operation: "UPDATE" },
      orderBy: { createdAt: "desc" },
    });

    await send(
      "post",
      `/projects/${slug}/history/${madePublic.id}/undo`,
    ).expect(200);

    expect(
      (await prisma.project.findUniqueOrThrow({ where: { slug } })).visibility,
    ).toBe("PRIVATE");
    expect(await purgesQueued(1)).toEqual([urlsOf(imageId)]);
  });

  it("purges nothing when a private world is made public", async () => {
    const slug = await world("PRIVATE");
    await imageIn(slug);

    await send("patch", `/projects/${slug}`)
      .send({ visibility: "PUBLIC" })
      .expect(200);

    expect(await purgesQueued(0)).toEqual([]);
  });

  it("purges an image removed from a gallery in a public world", async () => {
    const slug = await world("PUBLIC");
    const imageId = await inGallery(slug);

    await send(
      "delete",
      `/projects/${slug}/entities/leia/images/${imageId}`,
    ).expect(200);

    expect(await purgesQueued(1)).toEqual([urlsOf(imageId)]);
  });

  it("purges nothing for a gallery change in a private world, whose images are never cached", async () => {
    const slug = await world("PRIVATE");
    const imageId = await inGallery(slug);

    await send(
      "delete",
      `/projects/${slug}/entities/leia/images/${imageId}`,
    ).expect(200);

    expect(await purgesQueued(0)).toEqual([]);
  });

  it("purges images the sweep deletes", async () => {
    const slug = await world("PUBLIC");
    const imageId = await imageIn(slug);

    await app
      .get(ImageSweepService)
      .sweep(new Date(Date.now() + SWEEP_GRACE_MS + 60_000));

    expect(await purgesQueued(1)).toEqual([urlsOf(imageId)]);
  });

  it("purges a published avatar when the profile is unpublished", async () => {
    const avatar = (
      await send("post", "/me/images")
        .attach("file", png, { filename: "me.png", contentType: "image/png" })
        .expect(201)
    ).body.id as string;
    const profile = {
      handle: "ada",
      displayName: "Ada",
      bio: "",
      links: [],
      avatarStyle: "IMAGE",
      avatarImageId: avatar,
    };
    await send("put", "/me/profile")
      .send({ ...profile, published: true })
      .expect(200);

    await send("put", "/me/profile")
      .send({ ...profile, published: false })
      .expect(200);

    expect(await purgesQueued(1)).toEqual([urlsOf(avatar)]);
  });

  it("purges nothing when CLOUDFLARE_ZONE_ID and CLOUDFLARE_API_TOKEN are not set", async () => {
    delete process.env.CLOUDFLARE_ZONE_ID;
    delete process.env.CLOUDFLARE_API_TOKEN;
    const slug = await world("PUBLIC");
    await imageIn(slug);

    await send("patch", `/projects/${slug}`)
      .send({ visibility: "PRIVATE" })
      .expect(200);

    expect(await purgesQueued(1)).toEqual([]);
  });
});
