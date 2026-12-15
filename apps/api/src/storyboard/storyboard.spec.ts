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

describe("Storyboard (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;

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

    const proj = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Story World" });
    projectSlug = proj.body.slug;
  });

  const base = () => `/v1/projects/${projectSlug}/storyboard`;

  // -------------------------------------------------------------------------
  // Plotlines
  // -------------------------------------------------------------------------

  describe("Plotlines", () => {
    it("creates a plotline", async () => {
      const res = await request(app.getHttpServer())
        .post(`${base()}/plotlines`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "The Ring Quest", description: "Destroy the One Ring" })
        .expect(201);

      expect(res.body).toMatchObject({
        name: "The Ring Quest",
        slug: "the-ring-quest",
      });
    });

    it("lists plotlines", async () => {
      await request(app.getHttpServer())
        .post(`${base()}/plotlines`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Plotline A" });
      await request(app.getHttpServer())
        .post(`${base()}/plotlines`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Plotline B" });

      const res = await request(app.getHttpServer())
        .get(`${base()}/plotlines`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .expect(200);

      expect(res.body).toHaveLength(2);
    });

    it("deletes a plotline", async () => {
      await request(app.getHttpServer())
        .post(`${base()}/plotlines`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Temp Plot" });

      await request(app.getHttpServer())
        .delete(`${base()}/plotlines/temp-plot`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .expect(204);
    });
  });

  // -------------------------------------------------------------------------
  // Works → Chapters → Scenes (hierarchical)
  // -------------------------------------------------------------------------

  describe("Works / Chapters / Scenes", () => {
    it("creates a work", async () => {
      const res = await request(app.getHttpServer())
        .post(`${base()}/works`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({
          title: "The Fellowship of the Ring",
          chronologicalOrder: 1,
          releaseOrder: 1,
        })
        .expect(201);

      expect(res.body).toMatchObject({
        title: "The Fellowship of the Ring",
        slug: "the-fellowship-of-the-ring",
      });
    });

    it("creates a full work → chapter → scene hierarchy", async () => {
      // Create work
      const work = await request(app.getHttpServer())
        .post(`${base()}/works`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({
          title: "Book One",
          chronologicalOrder: 1,
          releaseOrder: 1,
        });

      // Create chapter
      const chapter = await request(app.getHttpServer())
        .post(`${base()}/works/${work.body.slug}/chapters`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ title: "Chapter 1", sequenceNumber: 1 })
        .expect(201);

      expect(chapter.body.title).toBe("Chapter 1");

      // Create scene
      const scene = await request(app.getHttpServer())
        .post(`${base()}/scenes`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({
          chapterId: chapter.body.id,
          sequenceNumber: 1,
          title: "Opening Scene",
          description: "The story begins",
        })
        .expect(201);

      expect(scene.body.title).toBe("Opening Scene");

      // Verify the hierarchy via GET work
      const fullWork = await request(app.getHttpServer())
        .get(`${base()}/works/${work.body.slug}`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .expect(200);

      expect(fullWork.body.chapters).toHaveLength(1);
      expect(fullWork.body.chapters[0]._count.scenes).toBe(1);
    });

    it("refuses chapter and scene numbers below 1", async () => {
      const work = await request(app.getHttpServer())
        .post(`${base()}/works`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ title: "Book Zero", chronologicalOrder: 1, releaseOrder: 1 });

      await request(app.getHttpServer())
        .post(`${base()}/works/${work.body.slug}/chapters`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ title: "Prologue", sequenceNumber: 0 })
        .expect(400);
      const chapter = await request(app.getHttpServer())
        .post(`${base()}/works/${work.body.slug}/chapters`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ title: "Prologue", sequenceNumber: 1 })
        .expect(201);
      await request(app.getHttpServer())
        .post(`${base()}/scenes`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ chapterId: chapter.body.id, sequenceNumber: 0, title: "Dawn" })
        .expect(400);
      await request(app.getHttpServer())
        .patch(`${base()}/chapters/${chapter.body.id}`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ sequenceNumber: 0 })
        .expect(400);
    });

    describe("chapter limits, the same as the MCP chapter tools", () => {
      const send = (method: "post" | "patch", path: string, body: object) =>
        request(app.getHttpServer())
          [method](`${base()}${path}`)
          .set("Cookie", authCookie)
          .set("x-csrf-token", csrfToken)
          .send(body);

      async function chapterInWork() {
        const work = await send("post", "/works", {
          title: "Book One",
          chronologicalOrder: 1,
          releaseOrder: 1,
        }).expect(201);
        const chapter = await send(
          "post",
          `/works/${work.body.slug}/chapters`,
          { title: "Chapter 1", sequenceNumber: 1 },
        ).expect(201);
        return { workSlug: work.body.slug as string, id: chapter.body.id };
      }

      it("refuses a chapter title over 200 characters or a position below 1 when creating", async () => {
        const { workSlug } = await chapterInWork();

        const res = await send("post", `/works/${workSlug}/chapters`, {
          title: "x".repeat(201),
          sequenceNumber: -1,
        }).expect(400);

        expect(res.body.message).toEqual([
          "title must be shorter than or equal to 200 characters",
          "sequenceNumber must not be less than 1",
        ]);
        expect(await prisma.chapter.count()).toBe(1);
      });

      it("refuses a chapter title over 200 characters or a position below 1 when updating", async () => {
        const { id } = await chapterInWork();

        const res = await send("patch", `/chapters/${id}`, {
          title: "x".repeat(201),
          sequenceNumber: -1,
        }).expect(400);

        expect(res.body.message).toEqual([
          "title must be shorter than or equal to 200 characters",
          "sequenceNumber must not be less than 1",
        ]);
        expect(
          await prisma.chapter.findUniqueOrThrow({
            where: { id },
            select: { title: true, sequenceNumber: true },
          }),
        ).toEqual({ title: "Chapter 1", sequenceNumber: 1 });
      });

      it("accepts a 200-character chapter title at position 1", async () => {
        const { workSlug, id } = await chapterInWork();
        const title = "x".repeat(200);

        await send("post", `/works/${workSlug}/chapters`, {
          title,
          sequenceNumber: 1,
        }).expect(201);
        await send("patch", `/chapters/${id}`, {
          title,
          sequenceNumber: 1,
        }).expect(200);

        expect(
          await prisma.chapter.findMany({
            select: { title: true, sequenceNumber: true },
          }),
        ).toEqual([
          { title, sequenceNumber: 1 },
          { title, sequenceNumber: 1 },
        ]);
      });
    });
  });

  // -------------------------------------------------------------------------
  // Plot Points
  // -------------------------------------------------------------------------

  describe("Plot Points", () => {
    it("creates a plot point on a plotline", async () => {
      await request(app.getHttpServer())
        .post(`${base()}/plotlines`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Main Arc" });

      const res = await request(app.getHttpServer())
        .post(`${base()}/plotlines/main-arc/points`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ title: "Inciting Incident", sequenceNumber: 1 })
        .expect(201);

      expect(res.body.title).toBe("Inciting Incident");
    });
  });

  // -------------------------------------------------------------------------
  // Response shape
  // -------------------------------------------------------------------------

  describe("Response shape", () => {
    /** Paths of the objects in a JSON body that have a projectId. */
    function withProjectId(value: unknown, path = "$"): string[] {
      if (Array.isArray(value)) {
        return value.flatMap((item, i) => withProjectId(item, `${path}[${i}]`));
      }
      if (value === null || typeof value !== "object") return [];
      const own = "projectId" in value ? [path] : [];
      return [
        ...own,
        ...Object.entries(value).flatMap(([key, child]) =>
          withProjectId(child, `${path}.${key}`),
        ),
      ];
    }

    it("leaves the world id out of chapters, scenes, plot points, and their links", async () => {
      const send = async (
        method: "post" | "patch",
        path: string,
        body: object,
      ) =>
        (
          await request(app.getHttpServer())
            [method](`/v1/projects/${projectSlug}${path}`)
            .set("Cookie", authCookie)
            .set("x-csrf-token", csrfToken)
            .send(body)
        ).body;
      const get = async (path: string) =>
        (
          await request(app.getHttpServer())
            .get(`/v1/projects/${projectSlug}${path}`)
            .set("Cookie", authCookie)
            .set("x-csrf-token", csrfToken)
            .expect(200)
        ).body;
      await send("post", "/entities", { type: "CHARACTER", name: "Ilsa" });
      await send("post", "/entities", { type: "LOCATION", name: "Harbor" });
      await send("post", "/entities", { type: "LOCATION", name: "Reef" });
      await send("post", "/storyboard/plotlines", { name: "Rebellion" });
      await send("post", "/storyboard/plotlines", { name: "Exile" });
      await send("post", "/storyboard/works", {
        title: "Saltway",
        chronologicalOrder: 1,
        releaseOrder: 1,
      });
      const chapter = await send("post", "/storyboard/works/saltway/chapters", {
        title: "Low Tide",
        sequenceNumber: 1,
      });
      const scene = await send("post", "/storyboard/scenes", {
        chapterId: chapter.id,
        sequenceNumber: 1,
        characterSlugs: ["ilsa"],
        locationSlugs: ["harbor", "reef"],
        plotlineSlugs: ["rebellion", "exile"],
      });
      const point = await send(
        "post",
        "/storyboard/plotlines/rebellion/points",
        {
          title: "Trench run",
          entitySlugs: ["ilsa"],
          sceneId: scene.id,
        },
      );
      const image = await prisma.image.create({
        data: {
          projectId: (
            await prisma.project.findUniqueOrThrow({
              where: { slug: projectSlug },
            })
          ).id,
          storageKey: "story/ilsa.png",
          contentType: "image/png",
          byteSize: 1,
          width: 1,
          height: 1,
        },
      });
      const gallery = await send("post", "/entities/ilsa/images", {
        imageId: image.id,
      });

      const bodies = {
        overview: await get("/storyboard"),
        works: await get("/storyboard/works"),
        work: await get("/storyboard/works/saltway"),
        plotline: await get("/storyboard/plotlines/rebellion"),
        chapterScenes: await get(`/storyboard/scenes?chapterId=${chapter.id}`),
        workScenes: await get(`/storyboard/scenes?workId=${chapter.workId}`),
        scene: await get(`/storyboard/scenes/${scene.id}`),
        createdScene: scene,
        createdChapter: chapter,
        createdPoint: point,
        updatedScene: await send("patch", `/storyboard/scenes/${scene.id}`, {
          addCharacterSlugs: ["ilsa"],
        }),
        gallery,
        galleryList: await get("/entities/ilsa/images"),
        entity: await get("/entities/ilsa"),
        harbor: await get("/entities/harbor"),
      };
      expect(
        Object.fromEntries(
          Object.entries(bodies).map(([name, body]) => [
            name,
            withProjectId(body),
          ]),
        ),
      ).toEqual({
        // Works, plotlines, and entities had a projectId before links did.
        overview: ["$.plotlines[0]", "$.plotlines[1]", "$.works[0]"],
        works: ["$[0]"],
        work: ["$"],
        plotline: ["$"],
        chapterScenes: [],
        workScenes: [],
        scene: [],
        createdScene: [],
        createdChapter: [],
        createdPoint: [],
        updatedScene: [],
        gallery: [],
        galleryList: [],
        entity: ["$"],
        harbor: ["$"],
      });
    });
  });
});
