import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
  giveSubscription,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";

/**
 * Slugs keep the script of the name ("Фортуна" becomes "фортуна"). Clients
 * send such a slug percent-encoded in the URL path, and the API must answer
 * it as the plain slug.
 */
describe("Slugs in non-Latin scripts (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let cookie: string;
  let csrfToken: string;
  let userId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    cookie = auth.cookie;
    csrfToken = auth.csrfToken;
    userId = auth.user.id;
    // Some tests create two worlds, more than the free plan allows.
    await giveSubscription(prisma, userId, "PRO");
  });

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http()
      .post(`/v1${path}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken)
      .send(body);
  const get = (path: string) => http().get(`/v1${path}`).set("Cookie", cookie);
  const encoded = (slug: string) => encodeURIComponent(slug);

  async function createWorld(name: string) {
    const res = await post("/projects", { name }).expect(201);
    return res.body as { id: string; slug: string; name: string };
  }

  it("gives a world named in Cyrillic a Cyrillic slug and serves it at the encoded URL", async () => {
    const world = await createWorld("Фортуна");
    expect(world.slug).toBe("фортуна");

    const res = await get(`/projects/${encoded("фортуна")}`).expect(200);
    expect(res.body).toMatchObject({ id: world.id, slug: "фортуна" });
  });

  it("gives an entity named in Korean a Korean slug and serves it at the encoded URL", async () => {
    await createWorld("Фортуна");
    const created = await post(`/projects/${encoded("фортуна")}/entities`, {
      type: "CHARACTER",
      name: "일련번호",
    }).expect(201);
    expect(created.body.slug).toBe("일련번호");

    const res = await get(
      `/projects/${encoded("фортуна")}/entities/${encoded("일련번호")}`,
    ).expect(200);
    expect(res.body).toMatchObject({ name: "일련번호", slug: "일련번호" });
  });

  it("numbers a second world with the same native-script name", async () => {
    await createWorld("瓦亞克納");
    const second = await createWorld("瓦亞克納");
    expect(second.slug).toBe("瓦亞克納-1");

    await get(`/projects/${encoded("瓦亞克納-1")}`).expect(200);
  });

  it("gives a name with no letters or digits the slug untitled", async () => {
    const world = await createWorld("🐉");
    expect(world.slug).toBe("untitled");
  });

  it("serves a public world's wiki pages at encoded native-script URLs", async () => {
    const world = await createWorld("Брикет Компани");
    expect(world.slug).toBe("брикет-компани");
    await prisma.project.update({
      where: { id: world.id },
      data: { visibility: "PUBLIC" },
    });
    const worldPath = encoded("брикет-компани");
    await post(`/projects/${worldPath}/entities`, {
      type: "LOCATION",
      name: "العالم الأعظم",
    }).expect(201);
    const article = await post(`/projects/${worldPath}/lore`, {
      title: "हिन्दी",
      content: "Text.",
    }).expect(201);
    expect(article.body.slug).toBe("हिन्दी");

    const overview = await http().get(`/v1/worlds/${worldPath}`).expect(200);
    expect(overview.body).toMatchObject({
      name: "Брикет Компани",
      slug: "брикет-компани",
    });

    const entity = await http()
      .get(`/v1/worlds/${worldPath}/entities/${encoded("العالم-الأعظم")}`)
      .expect(200);
    expect(entity.body).toMatchObject({
      name: "العالم الأعظم",
      slug: "العالم-الأعظم",
    });

    const lore = await http()
      .get(`/v1/worlds/${worldPath}/lore/${encoded("हिन्दी")}`)
      .expect(200);
    expect(lore.body).toMatchObject({ title: "हिन्दी", slug: "हिन्दी" });
  });

  it("accepts a project API key on the encoded native-script MCP URL and reports the encoded resource", async () => {
    const world = await createWorld("Фортуна");
    const { key } = await module
      .get(ApiKeysService)
      .create(world.id, userId, { name: "mcp", permissions: "READ_ONLY" });
    const path = `/v1/mcp/${encoded("фортуна")}`;

    const client = new TestMcpClient(app, path, key);
    const tools = await client.listTools();
    expect(tools).toContain("get_project");

    // The REST API checks the key's project against the decoded route slug.
    await http()
      .get(`/v1/projects/${encoded("фортуна")}/entities`)
      .set("Authorization", `Bearer ${key}`)
      .expect(200);

    const anon = await new TestMcpClient(app, path, null).rpc("tools/list");
    expect(anon.status).toBe(401);
    expect(anon.headers["www-authenticate"]).toContain(
      `resource_metadata="http://localhost:3021/.well-known/oauth-protected-resource${path}"`,
    );

    const metadata = await http()
      .get(`/.well-known/oauth-protected-resource${path}`)
      .expect(200);
    expect(metadata.body.resource).toBe(`http://localhost:3021${path}`);
  });
});
