import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import sharp from "sharp";
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  vi,
} from "vitest";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TEST_CALENDAR } from "../test/invented-calendar";
import { TestMcpClient } from "../test/mcp-client";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { PrismaService } from "../prisma/prisma.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import {
  REMOTE_IMAGE_TRANSPORT,
  RemoteImageTransport,
  RemoteResponse,
} from "../images/remote-image";

// A 3 x 2 pixel PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

const API = "http://localhost:3021/v1";

const IMAGE_ADDRESS = "93.184.215.14";

describe("MCP image and gallery tools (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let storage: InMemoryImageStorage;
  let transport: RemoteImageTransport;
  let projectSlug: string;
  let session: { cookie: string; csrfToken: string };
  let rw: TestMcpClient;
  let ro: TestMcpClient;
  let readWriteKey: string;

  beforeAll(async () => {
    const created = await createTestApp();
    ({ app, prisma, module } = created);
    storage = created.imageStorage as InMemoryImageStorage;
    transport = module.get<RemoteImageTransport>(REMOTE_IMAGE_TRANSPORT);
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    storage.objects.clear();
    const auth = await createAuthenticatedUser(prisma, module, {
      email: "mcp-images@example.com",
    });
    session = { cookie: auth.cookie, csrfToken: auth.csrfToken };
    const res = await rest("post", "/v1/projects", { name: "Gallery World" });
    projectSlug = res.body.slug;

    const keys = module.get(ApiKeysService);
    const readWrite = await keys.create(res.body.id, auth.user.id, {
      name: "rw",
      permissions: "READ_WRITE",
    });
    const readOnly = await keys.create(res.body.id, auth.user.id, {
      name: "ro",
      permissions: "READ_ONLY",
    });
    readWriteKey = readWrite.key;
    rw = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, readWriteKey);
    ro = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, readOnly.key);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  function rest(
    method: "get" | "post",
    path: string,
    body?: object,
  ): Promise<request.Response> {
    const req = request(app.getHttpServer())
      [method](path)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
    return body ? req.send(body) : req;
  }

  function response(status: number, body: Buffer[] = []): RemoteResponse {
    return {
      status,
      location: null,
      body: (async function* () {
        yield* body;
      })(),
      discard: () => {},
    };
  }

  /** Stands in for DNS and the remote servers; the fetcher's checks stay real. */
  function serve(
    dns: Record<string, string[]>,
    pages: Record<string, RemoteResponse>,
  ) {
    vi.spyOn(transport, "resolve").mockImplementation(
      async (host) => dns[host] ?? [],
    );
    return vi
      .spyOn(transport, "get")
      .mockImplementation(async (url) => pages[url.href] ?? response(404));
  }

  async function uploadPng(): Promise<string> {
    const res = await rw.run<{ id: string }>("upload_image", {
      data: PNG.toString("base64"),
    });
    expect(res.ok, res.text).toBe(true);
    return res.data.id;
  }

  async function createCharacter(name: string): Promise<string> {
    const res = await rw.run<{ slug: string }>("create_entity", {
      type: "CHARACTER",
      name,
    });
    expect(res.ok, res.text).toBe(true);
    return res.data.slug;
  }

  describe("upload_image", () => {
    it("stores base64 PNG bytes as a project image", async () => {
      const res = await rw.run<{ id: string }>("upload_image", {
        data: PNG.toString("base64"),
      });

      expect(res.ok, res.text).toBe(true);
      expect(res.data).toEqual({
        id: res.data.id,
        url: `${API}/images/${res.data.id}`,
        width: 3,
        height: 2,
        contentType: "image/png",
        byteSize: PNG.byteLength,
      });
      const stored = await prisma.image.findUniqueOrThrow({
        where: { id: res.data.id },
      });
      expect(storage.objects.get(stored.storageKey)?.body).toEqual(PNG);
    });

    it("accepts a base64 data URL", async () => {
      const res = await rw.run<{ contentType: string }>("upload_image", {
        data: `data:image/png;base64,${PNG.toString("base64")}`,
      });

      expect(res.ok, res.text).toBe(true);
      expect(res.data.contentType).toBe("image/png");
    });

    it("accepts a base64 image larger than the API's default JSON body limit", async () => {
      const noise = await sharp({
        create: {
          width: 256,
          height: 256,
          channels: 3,
          background: "#000000",
          noise: { type: "gaussian", mean: 128, sigma: 40 },
        },
      })
        .png()
        .toBuffer();
      expect(noise.byteLength).toBeGreaterThan(150 * 1024);

      const res = await rw.run<{ byteSize: number; width: number }>(
        "upload_image",
        { data: noise.toString("base64") },
      );

      expect(res.ok, res.text).toBe(true);
      expect(res.data).toMatchObject({
        byteSize: noise.byteLength,
        width: 256,
      });
    });

    it("refuses data that is not base64", async () => {
      const res = await rw.run<{ error: string }>("upload_image", {
        data: "this is not base64!",
      });

      expect(res.ok).toBe(false);
      expect(res.data).toEqual({
        error: "data must be the image's bytes encoded as base64.",
      });
      expect(await prisma.image.count()).toBe(0);
    });

    it("refuses base64 bytes that are not an image", async () => {
      const res = await rw.run<{ error: string }>("upload_image", {
        data: Buffer.from("<html>not an image</html>").toString("base64"),
      });

      expect(res.ok).toBe(false);
      expect(res.data).toEqual({
        error: "Upload a PNG, JPEG, WebP, GIF, or SVG image.",
      });
      expect(await prisma.image.count()).toBe(0);
    });

    it("refuses a call with both url and data, and one with neither", async () => {
      const both = await rw.run<{ error: string }>("upload_image", {
        url: "https://img.example/a.png",
        data: PNG.toString("base64"),
      });
      const neither = await rw.run<{ error: string }>("upload_image", {});

      expect(both.data).toEqual({
        error: "Pass exactly one of url, data, or images.",
      });
      expect(neither.data).toEqual({
        error: "Pass exactly one of url, data, or images.",
      });
    });

    it("stores a list of images from data and URLs, returning results in order", async () => {
      serve(
        { "img.example": [IMAGE_ADDRESS] },
        { "https://img.example/a.png": response(200, [PNG]) },
      );

      const res = await rw.run<{
        results: { ok: boolean; id: string; contentType: string }[];
      }>("upload_image", {
        images: [
          { data: PNG.toString("base64") },
          { url: "https://img.example/a.png" },
        ],
      });

      expect(res.ok).toBe(true);
      const rows = await prisma.image.findMany({
        orderBy: { createdAt: "asc" },
      });
      expect(rows).toHaveLength(2);
      const stored = expect.objectContaining({
        ok: true,
        contentType: "image/png",
        width: 3,
        height: 2,
      });
      expect(res.data.results).toEqual([stored, stored]);
      expect(new Set(res.data.results.map((r) => r.id))).toEqual(
        new Set(rows.map((row) => row.id)),
      );
    });

    it("stores the good images in a list and reports why each other one failed", async () => {
      const res = await rw.run<{
        results: ({ ok: true; id: string } | { ok: false; error: string })[];
      }>("upload_image", {
        images: [
          { data: Buffer.from("<html>not an image</html>").toString("base64") },
          { data: PNG.toString("base64") },
          { url: "http://img.example/a.png" },
          { url: "https://img.example/a.png", data: PNG.toString("base64") },
        ],
      });

      const stored = await prisma.image.findMany();
      expect(stored).toHaveLength(1);
      expect(res.data.results).toEqual([
        { ok: false, error: "Upload a PNG, JPEG, WebP, GIF, or SVG image." },
        expect.objectContaining({ ok: true, id: stored[0]!.id }),
        { ok: false, error: "Only https URLs can be fetched." },
        { ok: false, error: "Pass either url or data, not both." },
      ]);
    });

    it("refuses a list of more than ten images and stores none", async () => {
      const res = await rw.run("upload_image", {
        images: Array.from({ length: 11 }, () => ({
          data: PNG.toString("base64"),
        })),
      });

      expect(res.ok).toBe(false);
      expect(res.data).toBe(
        "Input validation error: Invalid arguments for tool upload_image: images: Too big: expected array to have <=10 items",
      );
      expect(await prisma.image.count()).toBe(0);
    });

    it("downloads an image from a public https URL, following a redirect", async () => {
      const get = serve(
        { "img.example": [IMAGE_ADDRESS] },
        {
          "https://img.example/old.png": {
            ...response(301),
            location: "/new.png",
          },
          "https://img.example/new.png": response(200, [
            PNG.subarray(0, 10),
            PNG.subarray(10),
          ]),
        },
      );

      const res = await rw.run<{ id: string }>("upload_image", {
        url: "https://img.example/old.png",
      });

      expect(res.ok, res.text).toBe(true);
      expect(res.data).toEqual({
        id: res.data.id,
        url: `${API}/images/${res.data.id}`,
        width: 3,
        height: 2,
        contentType: "image/png",
        byteSize: PNG.byteLength,
      });
      expect(
        get.mock.calls.map(([url, address]) => [url.href, address]),
      ).toEqual([
        ["https://img.example/old.png", IMAGE_ADDRESS],
        ["https://img.example/new.png", IMAGE_ADDRESS],
      ]);
    });

    it("refuses an http URL without connecting", async () => {
      const get = serve({ "img.example": [IMAGE_ADDRESS] }, {});

      const res = await rw.run<{ error: string }>("upload_image", {
        url: "http://img.example/a.png",
      });

      expect(res.ok).toBe(false);
      expect(res.data).toEqual({ error: "Only https URLs can be fetched." });
      expect(get).not.toHaveBeenCalled();
    });

    it("refuses a host that resolves to a private address without connecting", async () => {
      const get = serve({ "intranet.example": ["10.0.0.5"] }, {});

      const res = await rw.run<{ error: string }>("upload_image", {
        url: "https://intranet.example/a.png",
      });

      expect(res.ok).toBe(false);
      expect(res.data).toEqual({
        error:
          "The image URL leads to a private or reserved network address, which cannot be fetched.",
      });
      expect(get).not.toHaveBeenCalled();
    });

    it("refuses a URL that names a loopback address", async () => {
      const get = serve({}, {});

      const res = await rw.run<{ error: string }>("upload_image", {
        url: "https://[::ffff:127.0.0.1]/a.png",
      });

      expect(res.data).toEqual({
        error:
          "The image URL leads to a private or reserved network address, which cannot be fetched.",
      });
      expect(get).not.toHaveBeenCalled();
    });

    it("refuses a redirect to a private address without following it", async () => {
      const get = serve(
        {
          "img.example": [IMAGE_ADDRESS],
          "metadata.example": ["169.254.169.254"],
        },
        {
          "https://img.example/a.png": {
            ...response(302),
            location: "https://metadata.example/latest",
          },
        },
      );

      const res = await rw.run<{ error: string }>("upload_image", {
        url: "https://img.example/a.png",
      });

      expect(res.data).toEqual({
        error:
          "The image URL leads to a private or reserved network address, which cannot be fetched.",
      });
      expect(get.mock.calls.map(([url]) => url.href)).toEqual([
        "https://img.example/a.png",
      ]);
      expect(await prisma.image.count()).toBe(0);
    });

    it("stops reading a body larger than 8 MB", async () => {
      const megabyte = Buffer.alloc(1024 * 1024);
      const chunks: Buffer[] = [PNG, ...Array<Buffer>(9).fill(megabyte)];
      let read = 0;
      serve(
        { "img.example": [IMAGE_ADDRESS] },
        {
          "https://img.example/huge.png": {
            ...response(200),
            body: (async function* () {
              for (const chunk of chunks) {
                read++;
                yield chunk;
              }
            })(),
          },
        },
      );

      const res = await rw.run<{ error: string }>("upload_image", {
        url: "https://img.example/huge.png",
      });

      expect(res.data).toEqual({ error: "Images can be at most 8 MB." });
      // The PNG header plus 8 MB fits; the ninth megabyte crosses the cap.
      expect(read).toBe(9);
      expect(await prisma.image.count()).toBe(0);
    });

    it("refuses downloaded bytes that are not an image, whatever the server calls them", async () => {
      serve(
        { "img.example": [IMAGE_ADDRESS] },
        {
          "https://img.example/a.png": response(200, [
            Buffer.from("<html>Not found</html>"),
          ]),
        },
      );

      const res = await rw.run<{ error: string }>("upload_image", {
        url: "https://img.example/a.png",
      });

      expect(res.data).toEqual({
        error: "Upload a PNG, JPEG, WebP, GIF, or SVG image.",
      });
      expect(await prisma.image.count()).toBe(0);
    });
  });

  describe("gallery tools", () => {
    it("adds, edits, reorders, and removes images, matching the REST gallery", async () => {
      const slug = await createCharacter("Ahsoka");
      const [a, b] = [await uploadPng(), await uploadPng()];

      expect(
        (await rw.run("add_gallery_image", { entitySlug: slug, imageId: a }))
          .ok,
      ).toBe(true);
      const added = await rw.run("add_gallery_image", {
        entitySlug: slug,
        imageId: b,
        label: "Rebels",
        caption: "On Lothal",
        crop: { x: 20, y: 80 },
      });
      expect(added.ok, added.text).toBe(true);

      const updated = await rw.run("update_gallery_image", {
        entitySlug: slug,
        imageId: b,
        isProfile: true,
        label: "Rebels era",
      });
      expect(updated.ok, updated.text).toBe(true);

      const reordered = await rw.run("reorder_gallery", {
        entitySlug: slug,
        imageIds: [b, a],
      });
      expect(reordered.ok, reordered.text).toBe(true);

      const entry = (imageId: string, fields: object) => ({
        imageId,
        url: `${API}/images/${imageId}`,
        width: 3,
        height: 2,
        contentType: "image/png",
        byteSize: PNG.byteLength,
        ...fields,
      });
      // jsonResult drops null fields, so a cleared label is absent.
      expect(reordered.data).toEqual([
        entry(b, {
          label: "Rebels era",
          caption: "On Lothal",
          position: 0,
          isProfile: true,
          crop: { x: 20, y: 80 },
        }),
        entry(a, { position: 1, isProfile: false, crop: { x: 50, y: 50 } }),
      ]);

      const viaRest = await rest(
        "get",
        `/v1/projects/${projectSlug}/entities/${slug}/images`,
      );
      expect(viaRest.body).toEqual([
        entry(b, {
          label: "Rebels era",
          caption: "On Lothal",
          position: 0,
          isProfile: true,
          crop: { x: 20, y: 80 },
        }),
        entry(a, {
          label: null,
          caption: null,
          position: 1,
          isProfile: false,
          crop: { x: 50, y: 50 },
        }),
      ]);

      const removed = await rw.run("remove_gallery_image", {
        entitySlug: slug,
        imageId: b,
      });
      expect(removed.ok, removed.text).toBe(true);
      expect(removed.data).toEqual([
        entry(a, { position: 0, isProfile: true, crop: { x: 50, y: 50 } }),
      ]);
    });

    it("records each gallery change in history as an edit by the API key", async () => {
      const slug = await createCharacter("Han");
      const id = await uploadPng();
      await rw.run("add_gallery_image", {
        entitySlug: slug,
        imageId: id,
        label: "Bespin",
      });
      await rw.run("update_gallery_image", {
        entitySlug: slug,
        imageId: id,
        crop: { x: 50, y: 15 },
      });
      const entity = await prisma.entity.findFirstOrThrow({ where: { slug } });

      const history = await rest(
        "get",
        `/v1/projects/${projectSlug}/history?targetModel=Entity&targetId=${entity.id}`,
      );

      expect(
        (
          history.body.entries as {
            operation: string;
            actorType: string;
            summary: string;
            beforeData: { images?: string[] } | null;
            afterData: { images?: string[] } | null;
          }[]
        ).map((e) => ({
          operation: e.operation,
          actorType: e.actorType,
          summary: e.summary,
          before: e.beforeData?.images,
          after: e.afterData?.images,
        })),
      ).toEqual([
        {
          operation: "UPDATE",
          actorType: "api_key",
          summary: "Repositioned image 'Bespin' in its frame",
          before: ["1. Bespin (profile)"],
          after: ["1. Bespin (crop 50%, 15%) (profile)"],
        },
        {
          operation: "UPDATE",
          actorType: "api_key",
          summary: "Added image 'Bespin' to the gallery",
          before: [],
          after: ["1. Bespin (profile)"],
        },
        {
          operation: "CREATE",
          actorType: "api_key",
          summary: "Created character Han",
          before: undefined,
          after: [],
        },
      ]);
    });

    it("shows gallery ids, labels, captions, profile, and crop in get_entity", async () => {
      const slug = await createCharacter("Leia");
      const id = await uploadPng();
      await rw.run("add_gallery_image", {
        entitySlug: slug,
        imageId: id,
        label: "Hoth",
        caption: "Echo Base",
      });

      const res = await ro.run<{ imageUrl: string; gallery: unknown[] }>(
        "get_entity",
        { entitySlug: slug },
      );

      expect(res.ok, res.text).toBe(true);
      expect(res.data.imageUrl).toBe(`${API}/images/${id}`);
      expect(res.data.gallery).toEqual([
        {
          imageId: id,
          url: `${API}/images/${id}`,
          label: "Hoth",
          caption: "Echo Base",
          position: 0,
          isProfile: true,
          crop: { x: 50, y: 50 },
          width: 3,
          height: 2,
          contentType: "image/png",
          byteSize: PNG.byteLength,
        },
      ]);
    });

    it("refuses a crop outside 0 to 100", async () => {
      const slug = await createCharacter("Rex");
      const id = await uploadPng();

      const res = await rw.run("add_gallery_image", {
        entitySlug: slug,
        imageId: id,
        crop: { x: 120, y: 50 },
      });

      expect(res.ok).toBe(false);
      const gallery = await rest(
        "get",
        `/v1/projects/${projectSlug}/entities/${slug}/images`,
      );
      expect(gallery.body).toEqual([]);
    });

    it("refuses an order that leaves out an image", async () => {
      const slug = await createCharacter("Ezra");
      const [a, b] = [await uploadPng(), await uploadPng()];
      await rw.run("add_gallery_image", { entitySlug: slug, imageId: a });
      await rw.run("add_gallery_image", { entitySlug: slug, imageId: b });

      const res = await rw.run("reorder_gallery", {
        entitySlug: slug,
        imageIds: [b],
      });

      expect(res.data).toEqual({
        error:
          "Send every image in the gallery exactly once, in the new order.",
      });
    });
  });

  describe("request size", () => {
    /** A tools/call request of about 1 MB, sent with the given bearer token. */
    function postMegabyte(token: string | null) {
      const body = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "upload_image",
          arguments: { data: "A".repeat(1024 * 1024) },
        },
      });
      const req = request(app.getHttpServer())
        .post(`/v1/mcp/${projectSlug}`)
        .set("Accept", "application/json, text/event-stream")
        .set("Content-Type", "application/json");
      return (token ? req.set("Authorization", `Bearer ${token}`) : req).send(
        body,
      );
    }

    // 413 rather than 401 shows the body was refused by the 100 kB limit
    // before the guard ran: under the 12 MB limit the body would have been
    // read in full and the guard would have answered 401.
    it("refuses a 1 MB body without a credential under the 100 kB limit", async () => {
      const res = await postMegabyte(null);

      expect(res.status).toBe(413);
    });

    it("refuses a 1 MB body with an unknown key under the 100 kB limit", async () => {
      const res = await postMegabyte("lrm_not_a_real_key");

      expect(res.status).toBe(413);
    });

    it("refuses a 1 MB body with a key for another world under the 100 kB limit", async () => {
      const res = await request(app.getHttpServer())
        .post("/v1/mcp/another-world")
        .set("Accept", "application/json, text/event-stream")
        .set("Content-Type", "application/json")
        .set("Authorization", `Bearer ${readWriteKey}`)
        .send(JSON.stringify({ padding: "A".repeat(1024 * 1024) }));

      expect(res.status).toBe(413);
    });

    it("still answers a small request without a credential with 401", async () => {
      const anon = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, null);

      const { status } = await anon.rpc("tools/list");

      expect(status).toBe(401);
    });

    it("parses a 1 MB body with a valid key, reaching the tool", async () => {
      const res = await postMegabyte(readWriteKey);

      expect(res.status).toBe(200);
      expect(res.text).toContain(
        "Upload a PNG, JPEG, WebP, GIF, or SVG image.",
      );
    });

    it("refuses a JSON-RPC batch without running any of its calls", async () => {
      const call = (id: number) => ({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: {
          name: "world",
          arguments: { project: { description: `Batch ${id}` } },
        },
      });

      const description = async () =>
        (
          await prisma.project.findUniqueOrThrow({
            where: { slug: projectSlug },
            select: { description: true },
          })
        ).description;
      const before = await description();

      const res = await request(app.getHttpServer())
        .post(`/v1/mcp/${projectSlug}`)
        .set("Accept", "application/json, text/event-stream")
        .set("Content-Type", "application/json")
        .set("Authorization", `Bearer ${readWriteKey}`)
        .send(JSON.stringify([call(1), call(2)]));

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32600,
          message:
            "Batch requests are not supported. Send one JSON-RPC message per request.",
        },
      });
      expect(await description()).toBe(before);
    });

    it("checks a valid key once per request, not again in the guard", async () => {
      const validate = vi.spyOn(module.get(ApiKeysService), "validate");

      const res = await rw.run("get_project");

      expect(res.ok, res.text).toBe(true);
      expect(validate).toHaveBeenCalledTimes(1);
    });
  });

  describe("read-only credentials", () => {
    const IMAGE_WRITE_TOOLS = ["upload_image", "gallery", "world"];

    it("offers the image upload, gallery, and world settings tools only to read-write credentials", async () => {
      const readWrite = await rw.listTools();
      const readOnly = await ro.listTools();

      expect(readWrite).toEqual(expect.arrayContaining(IMAGE_WRITE_TOOLS));
      expect(readOnly.filter((t) => IMAGE_WRITE_TOOLS.includes(t))).toEqual([]);
    });

    it("refuses an upload from a read-only credential and stores nothing", async () => {
      const res = await ro.run("upload_image", {
        data: PNG.toString("base64"),
      });

      expect(res.ok).toBe(false);
      expect(await prisma.image.count()).toBe(0);
    });

    it("marks only upload_image as reaching outside the world", async () => {
      const tools = await rw.listToolsFull();
      const openWorld = tools
        .filter((t) => t.annotations?.openWorldHint)
        .map((t) => t.name);

      expect(openWorld).toEqual(["upload_image"]);
    });
  });

  describe("update_timeline_config", () => {
    it("switches to a custom calendar and get_project's date guide follows", async () => {
      const res = await rw.run("update_timeline_config", {
        mode: "custom",
        start: 35000,
        end: 36000,
        labelPrefix: "Year ",
        labelSuffix: " AE",
      });

      expect(res.ok, res.text).toBe(true);
      const dateGuide =
        'Custom numeric calendar. Timeline events: set dateValue (and endDateValue for spans) to a number (the timeline is configured for 35000 to 36000; an event outside that range is allowed and the chart widens to show it); the gantt ignores the date string, so set date to the display label, e.g. "Year 35000 AE". Eras: startDate and endDate are numbers on the same scale.';
      expect(res.data).toEqual({
        mode: "custom",
        start: 35000,
        end: 36000,
        labelPrefix: "Year ",
        labelSuffix: " AE",
        zeroSide: "after",
        calendarVersion: expect.any(String),
        dateGuide,
      });

      const project = await ro.run<{ timeline: unknown }>("get_project");
      expect(project.data.timeline).toEqual(res.data);
    });

    it("puts year 0 before zero and get_project's date guide labels it that way", async () => {
      const res = await rw.run("update_timeline_config", {
        mode: "custom",
        start: -35,
        end: 36,
        labelSuffix: " ABY",
        beforeZeroSuffix: " BBY",
        zeroSide: "before",
      });

      expect(res.ok, res.text).toBe(true);
      expect(res.data).toEqual({
        mode: "custom",
        start: -35,
        end: 36,
        labelSuffix: " ABY",
        beforeZeroSuffix: " BBY",
        zeroSide: "before",
        calendarVersion: expect.any(String),
        dateGuide:
          'Custom numeric calendar. Timeline events: set dateValue (and endDateValue for spans) to a number (the timeline is configured for -35 to 36; an event outside that range is allowed and the chart widens to show it); the gantt ignores the date string, so set date to the display label, e.g. "35 BBY". Eras: startDate and endDate are numbers on the same scale. Values below zero are labeled by their distance from zero (-19 is "19 BBY"). Year 0 has two sides: 0 is "0 BBY" and 0.01 is "0 ABY". Give an event 0.01 to place it in "0 ABY".',
      });
      const project = await ro.run<{ timeline: unknown }>("get_project");
      expect(project.data.timeline).toEqual(res.data);
    });

    it("sets the range the relationship map opens at and get_project reports it", async () => {
      const res = await rw.run("update_timeline_config", {
        mode: "custom",
        start: 2000,
        end: 2100,
        mapRange: { start: 2050, end: 2070 },
      });

      expect(res.ok, res.text).toBe(true);
      expect(res.data).toEqual({
        mode: "custom",
        start: 2000,
        end: 2100,
        zeroSide: "after",
        mapRange: { start: 2050, end: 2070 },
        calendarVersion: expect.any(String),
        dateGuide:
          'Custom numeric calendar. Timeline events: set dateValue (and endDateValue for spans) to a number (the timeline is configured for 2000 to 2100; an event outside that range is allowed and the chart widens to show it); the gantt ignores the date string, so set date to the display label, e.g. "2000". Eras: startDate and endDate are numbers on the same scale.',
      });
      const project = await ro.run<{ timeline: unknown }>("get_project");
      expect(project.data.timeline).toEqual(res.data);
    });

    it("sets the story cutoff and get_project reports it", async () => {
      const res = await rw.run<{ publicUntil: string }>(
        "update_timeline_config",
        {
          mode: "custom",
          start: 2000,
          end: 2100,
          labelSuffix: " AR",
          publicUntil: { dateValue: 2050 },
        },
      );

      expect(res.ok, res.text).toBe(true);
      expect(res.data.publicUntil).toBe("2050 AR");
      const project = await ro.run<{ timeline: unknown }>("get_project");
      expect(project.data.timeline).toEqual(res.data);
    });

    it("reports a custom calendar's cutoff under the labels it has now", async () => {
      await rw.run("update_timeline_config", {
        mode: "custom",
        start: 2000,
        end: 2100,
        labelSuffix: " AR",
        publicUntil: { dateValue: 2050 },
      });

      await rw.run("update_timeline_config", { labelSuffix: " After Reach" });

      const project = await ro.run<{ timeline: { publicUntil: string } }>(
        "get_project",
      );
      expect(project.data.timeline.publicUntil).toBe("2050 After Reach");
    });

    it("refuses a zero side other than before or after", async () => {
      const res = await rw.run("update_timeline_config", {
        zeroSide: "middle",
      });

      expect(res.ok).toBe(false);
      const project = await ro.run<{ timeline: object }>("get_project");
      expect(project.data.timeline).toMatchObject({ zeroSide: "after" });
    });

    it("changes only the fields passed and clears a field set to null", async () => {
      await rw.run("update_timeline_config", {
        mode: "custom",
        start: 0,
        end: 500,
        labelPrefix: "Year ",
      });

      const res = await rw.run("update_timeline_config", {
        end: 900,
        labelPrefix: null,
      });

      expect(res.ok, res.text).toBe(true);
      expect(res.data).toEqual({
        mode: "custom",
        start: 0,
        end: 900,
        zeroSide: "after",
        calendarVersion: expect.any(String),
        dateGuide:
          'Custom numeric calendar. Timeline events: set dateValue (and endDateValue for spans) to a number (the timeline is configured for 0 to 900; an event outside that range is allowed and the chart widens to show it); the gantt ignores the date string, so set date to the display label, e.g. "0". Eras: startDate and endDate are numbers on the same scale.',
      });
    });

    describe("with months of its own", () => {
      /** First a calendar without months, so that the ids of the months are free. */
      const useMonths = async () => {
        await rw.run("update_timeline_config", {
          mode: "custom",
          labelSuffix: " AR",
        });
        return rw.run<{ calendarVersion: string }>("update_timeline_config", {
          calendar: TEST_CALENDAR,
        });
      };
      const shorterThaw = (days: number) => ({
        ...TEST_CALENDAR,
        parts: TEST_CALENDAR.parts.map((part) =>
          part.id === "m1" ? { ...part, days } : part,
        ),
      });

      it("keeps a calendar that someone else saved after the assistant read it", async () => {
        const { calendarVersion } = (await useMonths()).data;
        await rw.run("update_timeline_config", {
          calendar: shorterThaw(35),
          calendarVersion,
        });

        const refused = await rw.run("update_timeline_config", {
          calendar: shorterThaw(25),
          calendarVersion,
        });

        expect(refused.ok).toBe(false);
        expect(refused.text).toContain("Someone else changed");
        const project = await ro.run<{ timeline: object }>("get_project");
        expect(project.data.timeline).toMatchObject({
          calendar: withoutNulls(shorterThaw(35)),
        });
      });

      it("tells the assistant how to write dates, and takes a month without a day", async () => {
        const res = await useMonths();

        expect(res.ok, res.text).toBe(true);
        expect(res.data).toEqual({
          mode: "custom",
          labelSuffix: " AR",
          zeroSide: "after",
          calendar: withoutNulls(TEST_CALENDAR),
          calendarVersion: expect.any(String),
          dateGuide:
            'This world has a calendar of its own. Write dates as text in dateWritten (and endDateWritten for spans), only as exact as they are known: "1 Thaw 1182", "Thaw 1182", "Summer 1182", or "1182". Never make up a day or a month. The year in order: Thaw (40 days), Harvest (30 days), Frostfall (30 days). Seasons, named by the year they begin in: Summer, Winter. Dates are shown as "1 Thaw 1182 AR". In what you read, dateValue is the position in years. Eras: startWritten and endWritten take the same text.',
        });
        const project = await ro.run<{ timeline: unknown }>("get_project");
        expect(project.data.timeline).toEqual(res.data);

        const event = await rw.run("create_timeline_event", {
          name: "Siege",
          dateWritten: "Frostfall 1182",
        });
        expect(event.data).toMatchObject({
          date: "Frostfall 1182 AR",
          dateValue: 1182.7,
          dateWritten: "1182/m3",
        });
      });

      it("answers a change that shortens dates with its review, and saves it once the review is accepted", async () => {
        const { calendarVersion } = (await useMonths()).data;
        await rw.run("create_timeline_event", {
          name: "Siege",
          dateWritten: "14 Frostfall 1182",
        });
        const calendar = {
          ...TEST_CALENDAR,
          parts: TEST_CALENDAR.parts.map((part) =>
            part.id === "m3" ? { ...part, days: 10 } : part,
          ),
        };

        const refused = await rw.run("update_timeline_config", {
          calendar,
          calendarVersion,
        });

        expect(refused.ok).toBe(false);
        expect(refused.text).toContain("14 Frostfall 1182 AR");
        const review = JSON.parse(refused.text.split("Review: ")[1]!);
        expect(review.dates.items).toMatchObject([
          { before: "14 Frostfall 1182 AR", after: "Frostfall 1182 AR" },
        ]);

        const saved = await rw.run("update_timeline_config", {
          calendar,
          calendarVersion,
          acceptedPreview: review.digest,
        });
        expect(saved.ok, saved.text).toBe(true);
        expect(saved.data).toMatchObject({ calendar: withoutNulls(calendar) });
      });
    });

    it("refuses a start that is not before the end, counting the stored end", async () => {
      await rw.run("update_timeline_config", { start: 2000, end: 2100 });

      const res = await rw.run("update_timeline_config", { start: 2100 });

      expect(res.data).toEqual({
        error: "The timeline start (2100) must be less than its end (2100).",
      });
      const project = await ro.run<{ timeline: object }>("get_project");
      expect(project.data.timeline).toMatchObject({ start: 2000, end: 2100 });
    });

    it("refuses a mode that is not standard or custom", async () => {
      const res = await rw.run("update_timeline_config", { mode: "lunar" });

      expect(res.ok).toBe(false);
      const project = await ro.run<{ timeline: object }>("get_project");
      expect(project.data.timeline).toMatchObject({ mode: "standard" });
    });

    it("records the change in the world's history", async () => {
      await rw.run("update_timeline_config", { mode: "custom" });
      const project = await prisma.project.findFirstOrThrow({
        where: { slug: projectSlug },
      });

      const history = await rest(
        "get",
        `/v1/projects/${projectSlug}/history?targetModel=Project&targetId=${project.id}`,
      );

      expect(
        (
          history.body.entries as { operation: string; actorType: string }[]
        ).map((e) => [e.operation, e.actorType]),
      ).toEqual([
        ["UPDATE", "api_key"],
        ["CREATE", "user"],
      ]);
    });
  });
});

/** A value as tool results give it, which leave out null fields. */
function withoutNulls<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_key, field: unknown) => field ?? undefined),
  ) as T;
}
