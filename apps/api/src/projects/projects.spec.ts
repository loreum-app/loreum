import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
  giveSubscription,
} from "../test/helpers";

describe("Projects (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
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
    authCookie = auth.cookie;
    csrfToken = auth.csrfToken;
    userId = auth.user.id;
  });

  // -------------------------------------------------------------------------
  // CREATE
  // -------------------------------------------------------------------------

  describe("POST /v1/projects", () => {
    it("creates a project and returns it", async () => {
      const res = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Middle Earth", description: "Tolkien's world" })
        .expect(201);

      expect(res.body).toMatchObject({
        name: "Middle Earth",
        slug: "middle-earth",
        description: "Tolkien's world",
        ownerId: userId,
      });
      expect(res.body.id).toBeDefined();
    });

    it("returns 401 without auth", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .send({ name: "No Auth" })
        .expect(401);
    });

    it("returns 400 for missing name", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ description: "no name" })
        .expect(400);
    });

    it("creates a project with the requested visibility", async () => {
      const res = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Open World", visibility: "PUBLIC" })
        .expect(201);

      expect(res.body.visibility).toBe("PUBLIC");
    });

    it("makes the type of world asked for and a story by default", async () => {
      const create = (body: object) =>
        request(app.getHttpServer())
          .post("/v1/projects")
          .set("Cookie", authCookie)
          .set("x-csrf-token", csrfToken)
          .send(body)
          .expect(201);

      const campaign = await create({
        name: "Saltmere Campaign",
        kind: "TABLETOP",
      });
      const videoGame = await create({
        name: "Saltmere Online",
        kind: "VIDEO_GAME",
      });
      const story = await create({ name: "Saltmere Novel" });

      expect([
        campaign.body.kind,
        videoGame.body.kind,
        story.body.kind,
      ]).toEqual(["TABLETOP", "VIDEO_GAME", "STORY"]);
    });

    it("refuses an unknown world type", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Odd World", kind: "COMIC" })
        .expect(400);
    });

    it("defaults a new project to PRIVATE when visibility is omitted", async () => {
      const res = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Quiet World" })
        .expect(201);

      expect(res.body.visibility).toBe("PRIVATE");
    });

    it("rejects a visibility outside PRIVATE, PUBLIC, UNLISTED", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Odd World", visibility: "SECRET" })
        .expect(400);
    });

    it("starts a new project on the Loreum theme when none is chosen", async () => {
      const res = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Middle Earth" })
        .expect(201);

      expect(res.body.theme).toBe("loreum");
    });

    it("creates a project with the chosen theme", async () => {
      const res = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Middle Earth", theme: "fantasy" })
        .expect(201);

      expect(res.body.theme).toBe("fantasy");
      const stored = await prisma.project.findUniqueOrThrow({
        where: { id: res.body.id },
      });
      expect(stored.theme).toBe("fantasy");
    });

    it("rejects a theme outside the four themes", async () => {
      const res = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Neon World", theme: "neon" })
        .expect(400);

      expect(JSON.stringify(res.body.message)).toContain("theme");
      expect(await prisma.project.count()).toBe(0);
    });

    it("generates unique slugs for duplicate names", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Duplicate" })
        .expect(201);

      const res = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Duplicate" })
        .expect(201);

      expect(res.body.slug).toBe("duplicate-1");
    });

    it("lets a FREE user create several projects while billing is disabled", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "First" })
        .expect(201);

      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Second" })
        .expect(201);
    });

    describe("with billing enabled", () => {
      beforeEach(() => {
        process.env.BILLING_ENABLED = "true";
      });
      afterEach(() => {
        delete process.env.BILLING_ENABLED;
      });

      it("refuses a FREE user's second project with the plan's limit", async () => {
        await request(app.getHttpServer())
          .post("/v1/projects")
          .set("Cookie", authCookie)
          .set("x-csrf-token", csrfToken)
          .send({ name: "First" })
          .expect(201);

        const res = await request(app.getHttpServer())
          .post("/v1/projects")
          .set("Cookie", authCookie)
          .set("x-csrf-token", csrfToken)
          .send({ name: "Second" })
          .expect(403);

        expect(res.body.message).toBe(
          "Your plan allows 1 project. Upgrade to create more.",
        );
      });

      it("lets a PRO subscriber create several projects", async () => {
        await giveSubscription(prisma, userId, "PRO");

        await request(app.getHttpServer())
          .post("/v1/projects")
          .set("Cookie", authCookie)
          .set("x-csrf-token", csrfToken)
          .send({ name: "First" })
          .expect(201);

        await request(app.getHttpServer())
          .post("/v1/projects")
          .set("Cookie", authCookie)
          .set("x-csrf-token", csrfToken)
          .send({ name: "Second" })
          .expect(201);
      });
    });
  });

  // -------------------------------------------------------------------------
  // READ
  // -------------------------------------------------------------------------

  describe("GET /v1/projects", () => {
    it("lists only the user's projects", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Project A" });
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Project B" });

      // Second user shouldn't see first user's projects
      const other = await createAuthenticatedUser(prisma, module, {
        email: "other@example.com",
      });

      const res = await request(app.getHttpServer())
        .get("/v1/projects")
        .set("Cookie", other.cookie)
        .set("x-csrf-token", other.csrfToken)
        .expect(200);

      expect(res.body).toHaveLength(0);
    });
  });

  describe("GET /v1/projects/:slug", () => {
    it("returns a project by slug", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Test Project" });

      const res = await request(app.getHttpServer())
        .get("/v1/projects/test-project")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .expect(200);

      expect(res.body.name).toBe("Test Project");
    });

    it("returns 404 for non-existent project", async () => {
      await request(app.getHttpServer())
        .get("/v1/projects/does-not-exist")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .expect(404);
    });

    it("answers another user's project with the same 404 as a missing one", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Private" });

      const other = await createAuthenticatedUser(prisma, module, {
        email: "intruder@example.com",
      });

      const theirs = await request(app.getHttpServer())
        .get("/v1/projects/private")
        .set("Cookie", other.cookie)
        .set("x-csrf-token", other.csrfToken)
        .expect(404);
      const missing = await request(app.getHttpServer())
        .get("/v1/projects/no-such-world")
        .set("Cookie", other.cookie)
        .set("x-csrf-token", other.csrfToken)
        .expect(404);

      expect(theirs.body).toEqual(missing.body);
    });
  });

  describe("GET /v1/projects/:slug/summary", () => {
    it("counts a project's entities by type alongside its other content", async () => {
      const post = (path: string, body: object) =>
        request(app.getHttpServer())
          .post(path)
          .set("Cookie", authCookie)
          .set("x-csrf-token", csrfToken)
          .send(body)
          .expect(201);

      await post("/v1/projects", {
        name: "Ashen Reach",
        description: "Drowned kingdoms",
      });
      await post("/v1/projects/ashen-reach/entities", {
        type: "CHARACTER",
        name: "Ilsa Vane",
      });
      await post("/v1/projects/ashen-reach/entities", {
        type: "CHARACTER",
        name: "Corvin Hale",
      });
      await post("/v1/projects/ashen-reach/entities", {
        type: "LOCATION",
        name: "Saltmere",
      });
      await post("/v1/projects/ashen-reach/relationships", {
        sourceEntitySlug: "ilsa-vane",
        targetEntitySlug: "corvin-hale",
        label: "apprentice of",
        targetLabel: "master of",
      });

      const res = await request(app.getHttpServer())
        .get("/v1/projects/ashen-reach/summary")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .expect(200);

      expect(res.body).toMatchObject({
        name: "Ashen Reach",
        slug: "ashen-reach",
        description: "Drowned kingdoms",
        counts: {
          entities: { CHARACTER: 2, LOCATION: 1 },
          relationships: 1,
          loreArticles: 0,
          timelineEvents: 0,
          eras: 0,
          plotlines: 0,
          works: 0,
          tags: 0,
        },
      });
    });

    it("refuses another user's project", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Private" });

      const other = await createAuthenticatedUser(prisma, module, {
        email: "intruder@example.com",
      });

      await request(app.getHttpServer())
        .get("/v1/projects/private/summary")
        .set("Cookie", other.cookie)
        .set("x-csrf-token", other.csrfToken)
        .expect(404);
    });
  });

  // -------------------------------------------------------------------------
  // UPDATE
  // -------------------------------------------------------------------------

  describe("PATCH /v1/projects/:slug", () => {
    it("updates project name and regenerates slug", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Old Name" });

      const res = await request(app.getHttpServer())
        .patch("/v1/projects/old-name")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "New Name" })
        .expect(200);

      expect(res.body.name).toBe("New Name");
      expect(res.body.slug).toBe("new-name");
    });

    it("updates description without changing slug", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Stable Slug" });

      const res = await request(app.getHttpServer())
        .patch("/v1/projects/stable-slug")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ description: "Updated description" })
        .expect(200);

      expect(res.body.slug).toBe("stable-slug");
      expect(res.body.description).toBe("Updated description");
    });

    it("clears the description to null when an empty string is sent", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Described", description: "Something" });

      const res = await request(app.getHttpServer())
        .patch("/v1/projects/described")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ description: "" })
        .expect(200);

      expect(res.body.description).toBeNull();
    });

    it("changes the theme without writing a history entry", async () => {
      const created = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Themed" });
      const projectId = created.body.id;
      const before = await prisma.ledgerEntry.count({ where: { projectId } });

      const res = await request(app.getHttpServer())
        .patch("/v1/projects/themed")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ theme: "console" })
        .expect(200);

      expect(res.body.theme).toBe("console");
      expect(await prisma.ledgerEntry.count({ where: { projectId } })).toBe(
        before,
      );
    });

    it("rejects a theme outside the four themes when updating", async () => {
      const created = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Steady", theme: "fantasy" });

      const res = await request(app.getHttpServer())
        .patch("/v1/projects/steady")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ theme: "neon" })
        .expect(400);

      expect(JSON.stringify(res.body.message)).toContain("theme");
      const stored = await prisma.project.findUniqueOrThrow({
        where: { id: created.body.id },
      });
      expect(stored.theme).toBe("fantasy");
    });

    it("records a rename sent with a theme change, without the theme", async () => {
      const created = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Middle Earth" });
      const projectId = created.body.id;
      const before = await prisma.ledgerEntry.count({ where: { projectId } });

      await request(app.getHttpServer())
        .patch("/v1/projects/middle-earth")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Arda", theme: "flat" })
        .expect(200);

      const entries = await prisma.ledgerEntry.findMany({
        where: { projectId },
        orderBy: { createdAt: "desc" },
      });
      expect(entries).toHaveLength(before + 1);
      const entry = entries[0]!;
      expect([
        JSON.stringify(entry.beforeData).includes('"theme"'),
        JSON.stringify(entry.afterData).includes('"theme"'),
      ]).toEqual([false, false]);
      const stored = await prisma.project.findUniqueOrThrow({
        where: { id: projectId },
      });
      expect({ name: stored.name, theme: stored.theme }).toEqual({
        name: "Arda",
        theme: "flat",
      });
    });
  });

  describe("removed graph layout", () => {
    it("no longer serves the graph layout routes", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Layout World" })
        .expect(201);

      await request(app.getHttpServer())
        .get("/v1/projects/layout-world/graph-layout")
        .set("Cookie", authCookie)
        .expect(404);
      await request(app.getHttpServer())
        .patch("/v1/projects/layout-world/graph-layout")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ a: { x: 1, y: 2 } })
        .expect(404);
    });

    it("undoes a project settings change recorded with a graph layout in its snapshot", async () => {
      const created = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Old Entry", description: "old" })
        .expect(201);
      const projectId = created.body.id;
      await request(app.getHttpServer())
        .patch("/v1/projects/old-entry")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ description: "new" })
        .expect(200);
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, targetModel: "Project", operation: "UPDATE" },
        orderBy: { sequence: "desc" },
      });
      // Entries recorded before the column was dropped carry the saved layout.
      const restore = entry.restoreData as {
        rows: { project: Record<string, unknown>[] };
      };
      restore.rows.project[0]!.graphLayout = { a: { x: 1, y: 2 } };
      await prisma.ledgerEntry.update({
        where: { id: entry.id },
        data: { restoreData: JSON.parse(JSON.stringify(restore)) },
      });

      await request(app.getHttpServer())
        .post(`/v1/projects/old-entry/history/${entry.id}/undo`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .expect(200);

      const stored = await prisma.project.findUniqueOrThrow({
        where: { id: projectId },
      });
      // The undo restores the description and leaves the rest of the row as
      // it was, with no trace of the dropped layout.
      expect(stored).toMatchObject({
        id: projectId,
        name: "Old Entry",
        slug: "old-entry",
        description: "old",
        visibility: "PRIVATE",
        theme: "loreum",
        usePronouns: false,
        timelineMode: "standard",
        timelineStart: null,
        timelineEnd: null,
        creditKind: "NONE",
      });
      expect(stored).not.toHaveProperty("graphLayout");
    });
  });

  // -------------------------------------------------------------------------
  // DELETE
  // -------------------------------------------------------------------------

  describe("DELETE /v1/projects/:slug", () => {
    it("deletes a project", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "To Delete" });

      await request(app.getHttpServer())
        .delete("/v1/projects/to-delete")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .expect(204);

      await request(app.getHttpServer())
        .get("/v1/projects/to-delete")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .expect(404);
    });

    it("refuses a read-write API key and keeps the project", async () => {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Kept World" })
        .expect(201);
      await giveSubscription(prisma, userId, "PRO");
      const key = await request(app.getHttpServer())
        .post("/v1/projects/kept-world/api-keys")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Automation", permissions: "READ_WRITE" })
        .expect(201);

      const res = await request(app.getHttpServer())
        .delete("/v1/projects/kept-world")
        .set("Authorization", `Bearer ${key.body.key}`)
        .expect(403);

      expect(res.body.message).toBe(
        "This action needs a signed-in session; API keys cannot use it",
      );
      expect(
        await prisma.project.count({ where: { slug: "kept-world" } }),
      ).toBe(1);
    });
  });
});
