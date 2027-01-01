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
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";

describe("Lore articles anchored to the timeline (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let cookie: string;
  let csrf: string;
  let slug: string;
  let mcp: TestMcpClient;
  let yavinId: string;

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
    csrf = auth.csrfToken;
    const project = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf)
      .send({ name: "Galaxy", visibility: "PUBLIC" })
      .expect(201);
    slug = project.body.slug;
    const key = await module
      .get(ApiKeysService)
      .create(project.body.id, auth.user.id, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    mcp = new TestMcpClient(app, `/v1/mcp/${slug}`, key.key);
    await call("post", "/timeline/eras", {
      name: "Galactic Civil War",
      startDate: 0,
      endDate: 100,
    }).expect(201);
    const yavin = await call("post", "/timeline", {
      name: "Battle of Yavin",
      date: "0010-01-01",
      sortOrder: 1,
    }).expect(201);
    yavinId = yavin.body.id;
  });

  function call(
    method: "get" | "post" | "patch" | "delete",
    path: string,
    body?: object,
  ) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf);
    return body ? req.send(body) : req;
  }

  const publicGet = (path: string) =>
    request(app.getHttpServer()).get(`/v1/worlds/${slug}${path}`).expect(200);

  const article = {
    id: expect.any(String),
    title: "The Death Star Run",
    slug: "the-death-star-run",
  };

  it("lists an article at its event and era in the workspace and on the public wiki", async () => {
    const created = await call("post", "/lore", {
      title: "The Death Star Run",
      content: "Rebel pilots attack.",
      timelineEventId: yavinId,
      eraSlug: "galactic-civil-war",
    }).expect(201);

    expect({
      timelineEvent: created.body.timelineEvent,
      era: created.body.era,
    }).toEqual({
      timelineEvent: {
        id: yavinId,
        name: "Battle of Yavin",
        date: "0010-01-01",
      },
      era: {
        id: expect.any(String),
        name: "Galactic Civil War",
        slug: "galactic-civil-war",
      },
    });
    const events = await call("get", "/timeline").expect(200);
    const eras = await call("get", "/timeline/eras").expect(200);
    expect(
      events.body.map((e: { loreArticles: unknown }) => e.loreArticles),
    ).toEqual([[article]]);
    expect(
      eras.body.map((e: { loreArticles: unknown }) => e.loreArticles),
    ).toEqual([[article]]);

    const publicEvents = await publicGet("/timeline");
    const publicEras = await publicGet("/eras");
    const publicArticle = await publicGet("/lore/the-death-star-run");
    expect({
      event: publicEvents.body.map(
        (e: { loreArticles: unknown }) => e.loreArticles,
      ),
      era: publicEras.body.map(
        (e: { loreArticles: unknown }) => e.loreArticles,
      ),
      anchor: {
        timelineEvent: publicArticle.body.timelineEvent,
        era: publicArticle.body.era,
      },
    }).toEqual({
      event: [[article]],
      era: [[article]],
      anchor: {
        timelineEvent: {
          id: yavinId,
          name: "Battle of Yavin",
          date: "0010-01-01",
          dateValue: null,
          dateWritten: null,
        },
        era: {
          id: expect.any(String),
          name: "Galactic Civil War",
          slug: "galactic-civil-war",
        },
      },
    });
  });

  it("clears an anchor sent as null and keeps the other", async () => {
    await call("post", "/lore", {
      title: "The Death Star Run",
      content: "Rebel pilots attack.",
      timelineEventId: yavinId,
      eraSlug: "galactic-civil-war",
    }).expect(201);

    const updated = await call("patch", "/lore/the-death-star-run", {
      timelineEventId: null,
    }).expect(200);

    expect([updated.body.timelineEvent, updated.body.era?.slug]).toEqual([
      null,
      "galactic-civil-war",
    ]);
  });

  it("refuses an event from another world and an unknown era", async () => {
    const other = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf)
      .send({ name: "Elsewhere" })
      .expect(201);
    const foreign = await request(app.getHttpServer())
      .post(`/v1/projects/${other.body.slug}/timeline`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf)
      .send({ name: "Far away", date: "0001-01-01", sortOrder: 1 })
      .expect(201);

    const wrongEvent = await call("post", "/lore", {
      title: "A",
      content: "a",
      timelineEventId: foreign.body.id,
    }).expect(400);
    const wrongEra = await call("post", "/lore", {
      title: "B",
      content: "b",
      eraSlug: "no-such-era",
    }).expect(400);

    expect([wrongEvent.body.message, wrongEra.body.message]).toEqual([
      "timelineEventId does not belong to this project",
      'eraSlug "no-such-era" matches no era.',
    ]);
    expect(await prisma.loreArticle.count()).toBe(0);
  });

  it("unanchors an article when its event is deleted, and undo anchors it again", async () => {
    await call("post", "/lore", {
      title: "The Death Star Run",
      content: "Rebel pilots attack.",
      timelineEventId: yavinId,
    }).expect(201);

    await call("delete", `/timeline/${yavinId}`).expect(204);
    const afterDelete = await call("get", "/lore/the-death-star-run").expect(
      200,
    );
    const entry = await call(
      "get",
      `/history?targetModel=TimelineEvent&targetId=${yavinId}`,
    ).expect(200);
    await call("post", `/history/${entry.body.entries[0].id}/undo`).expect(200);
    const afterUndo = await call("get", "/lore/the-death-star-run").expect(200);

    expect([
      afterDelete.body.timelineEvent,
      afterUndo.body.timelineEvent?.id,
    ]).toEqual([null, yavinId]);
  });

  it("unanchors an article when its era is deleted, and undo anchors it again", async () => {
    await call("post", "/lore", {
      title: "The Death Star Run",
      content: "Rebel pilots attack.",
      eraSlug: "galactic-civil-war",
    }).expect(201);
    const era = (await call("get", "/timeline/eras").expect(200)).body[0];

    await call("delete", "/timeline/eras/galactic-civil-war").expect(204);
    const afterDelete = await call("get", "/lore/the-death-star-run").expect(
      200,
    );
    const entry = await call(
      "get",
      `/history?targetModel=Era&targetId=${era.id}`,
    ).expect(200);
    await call("post", `/history/${entry.body.entries[0].id}/undo`).expect(200);
    const afterUndo = await call("get", "/lore/the-death-star-run").expect(200);

    expect([afterDelete.body.era, afterUndo.body.era]).toEqual([
      null,
      { id: era.id, name: "Galactic Civil War", slug: "galactic-civil-war" },
    ]);
  });

  it("anchors an article through MCP create_lore_article and update_lore_article", async () => {
    const created = await mcp.run<{ timelineEvent: { id: string } | null }>(
      "create_lore_article",
      {
        title: "The Death Star Run",
        content: "Rebel pilots attack.",
        timelineEventId: yavinId,
      },
    );
    const updated = await mcp.run<{
      era: { slug: string } | null;
      timelineEvent: unknown;
    }>("update_lore_article", {
      articleSlug: "the-death-star-run",
      eraSlug: "galactic-civil-war",
      timelineEventId: null,
    });

    expect([created.ok, created.data.timelineEvent?.id]).toEqual([
      true,
      yavinId,
    ]);
    expect([
      updated.ok,
      updated.data.era?.slug,
      // MCP results leave out null fields.
      updated.data.timelineEvent ?? null,
    ]).toEqual([true, "galactic-civil-war", null]);
  });
});
