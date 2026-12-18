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

describe("Lore (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;

  beforeAll(async () => {
    // Records can be marked secret only while collaboration is on.
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    authCookie = auth.cookie;
    csrfToken = auth.csrfToken;

    const proj = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Lore World" });
    projectSlug = proj.body.slug;
  });

  const base = () => `/v1/projects/${projectSlug}/lore`;

  it("creates a lore article", async () => {
    const res = await request(app.getHttpServer())
      .post(base())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({
        title: "The One Ring",
        content: "Forged by Sauron in the fires of Mount Doom.",
        category: "artifacts",
      })
      .expect(201);

    expect(res.body).toMatchObject({
      title: "The One Ring",
      slug: "the-one-ring",
      category: "artifacts",
    });
  });

  it("lists lore articles", async () => {
    await request(app.getHttpServer())
      .post(base())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ title: "Article A", content: "Content A" });
    await request(app.getHttpServer())
      .post(base())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ title: "Article B", content: "Content B" });

    const res = await request(app.getHttpServer())
      .get(base())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .expect(200);

    expect(res.body).toHaveLength(2);
  });

  it("gets a lore article by slug", async () => {
    await request(app.getHttpServer())
      .post(base())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ title: "History of Gondor", content: "Long ago..." });

    const res = await request(app.getHttpServer())
      .get(`${base()}/history-of-gondor`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .expect(200);

    expect(res.body.title).toBe("History of Gondor");
  });

  it("updates a lore article", async () => {
    await request(app.getHttpServer())
      .post(base())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ title: "Draft Article", content: "v1" });

    const res = await request(app.getHttpServer())
      .patch(`${base()}/draft-article`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ content: "v2 revised" })
      .expect(200);

    expect(res.body.content).toBe("v2 revised");
  });

  it("keeps an article created secret secret through other edits, and clears the mark when asked", async () => {
    const send = (method: "post" | "patch", path: string, body: object) =>
      request(app.getHttpServer())
        [method](path)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send(body);

    const created = await send("post", base(), {
      title: "The Hidden Vault",
      content: "Beneath the keep.",
      secret: true,
    }).expect(201);
    const edited = await send("patch", `${base()}/the-hidden-vault`, {
      content: "Beneath the old keep.",
    }).expect(200);
    const cleared = await send("patch", `${base()}/the-hidden-vault`, {
      secret: false,
    }).expect(200);
    const stored = await prisma.loreArticle.findUniqueOrThrow({
      where: { id: created.body.id },
      select: { secret: true },
    });

    expect([
      created.body.secret,
      edited.body.secret,
      cleared.body.secret,
      stored.secret,
    ]).toEqual([true, true, false, false]);
  });

  it("refuses an article body over 100,000 characters", async () => {
    const res = await request(app.getHttpServer())
      .post(base())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ title: "Too Long", content: "a".repeat(100_001) })
      .expect(400);

    expect(res.body.message).toEqual([
      "content must be shorter than or equal to 100000 characters",
    ]);
  });

  it("serves an article stored over the limit and accepts a shorter body", async () => {
    const created = await request(app.getHttpServer())
      .post(base())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ title: "Old Epic", content: "short" })
      .expect(201);
    const longBody = "a".repeat(150_000);
    await prisma.loreArticle.update({
      where: { id: created.body.id },
      data: { content: longBody },
    });

    const read = await request(app.getHttpServer())
      .get(`${base()}/old-epic`)
      .set("Cookie", authCookie)
      .expect(200);
    expect(read.body.content).toBe(longBody);

    const saved = await request(app.getHttpServer())
      .patch(`${base()}/old-epic`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ content: "Trimmed to size." })
      .expect(200);
    expect(saved.body.content).toBe("Trimmed to size.");
  });

  it("deletes a lore article", async () => {
    await request(app.getHttpServer())
      .post(base())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ title: "Temp", content: "delete me" });

    await request(app.getHttpServer())
      .delete(`${base()}/temp`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .expect(204);

    await request(app.getHttpServer())
      .get(`${base()}/temp`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .expect(404);
  });
});
