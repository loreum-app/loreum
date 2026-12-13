import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
  giveSubscription,
} from "../test/helpers";

interface Session {
  userId: string;
  cookie: string;
  csrfToken: string;
}

describe("Project export (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let projectId: string;
  let imageId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  async function signIn(email: string): Promise<Session> {
    const auth = await createAuthenticatedUser(prisma, module, { email });
    return {
      userId: auth.user.id,
      cookie: auth.cookie,
      csrfToken: auth.csrfToken,
    };
  }

  async function createProject(session: Session, name: string) {
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken)
      .send({ name })
      .expect(201);
    return res.body as { id: string; slug: string };
  }

  function exportOf(slug: string, headers: Record<string, string> = {}) {
    return request(app.getHttpServer())
      .get(`/v1/projects/${slug}/export`)
      .set("Cookie", owner.cookie)
      .set(headers);
  }

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await signIn("owner@example.com");
    const project = await createProject(owner, "Yavin World");
    projectId = project.id;

    const png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#3366cc" },
    })
      .png()
      .toBuffer();
    const upload = await request(app.getHttpServer())
      .post("/v1/projects/yavin-world/images")
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .attach("file", png, {
        filename: "luke.png",
        contentType: "application/octet-stream",
      })
      .expect(201);
    imageId = upload.body.id;

    const luke = await prisma.entity.create({
      data: {
        projectId,
        type: "CHARACTER",
        name: "Luke Skywalker",
        slug: "luke-skywalker",
        secrets: "Vader's son",
        character: { create: {} },
        names: { create: { name: "Farm Boy", position: 0 } },
        statuses: { create: { status: "Alive", position: 0 } },
        gallery: { create: { imageId, position: 0, isProfile: true } },
      },
    });
    const leia = await prisma.entity.create({
      data: {
        projectId,
        type: "CHARACTER",
        name: "Leia Organa",
        slug: "leia-organa",
        character: { create: {} },
      },
    });
    await prisma.relationship.create({
      data: {
        projectId,
        sourceEntityId: luke.id,
        targetEntityId: leia.id,
        label: "twin",
      },
    });
    await prisma.era.create({
      data: {
        projectId,
        name: "Imperial Era",
        slug: "imperial-era",
        startDate: 0,
        endDate: 10,
      },
    });
    await prisma.timelineEvent.create({
      data: {
        projectId,
        name: "Battle of Yavin",
        date: "0",
        sortOrder: 0,
      },
    });
    await prisma.loreArticle.create({
      data: {
        projectId,
        title: "The Force",
        slug: "the-force",
        content: "An energy field.",
      },
    });
    await prisma.tag.create({ data: { projectId, name: "jedi" } });
    const work = await prisma.work.create({
      data: {
        projectId,
        title: "A New Hope",
        slug: "a-new-hope",
        chronologicalOrder: 1,
        releaseOrder: 1,
      },
    });
    const chapter = await prisma.chapter.create({
      data: { workId: work.id, title: "Tatooine", sequenceNumber: 1 },
    });
    await prisma.scene.create({
      data: { chapterId: chapter.id, sequenceNumber: 1, title: "Droids" },
    });
  });

  it("returns every kind of record in the project, including secrets and the image list", async () => {
    const res = await exportOf("yavin-world").expect(200);

    expect(Object.keys(res.body).sort()).toEqual(
      [
        "format",
        "version",
        "exportedAt",
        "project",
        "entities",
        "itemTypes",
        "entityFieldSchemas",
        "builtInTypeAppearances",
        "relationships",
        "eras",
        "timelineEvents",
        "loreCategories",
        "loreArticles",
        "tags",
        "plotlines",
        "plotPoints",
        "works",
        "chapters",
        "scenes",
        "maps",
        "images",
      ].sort(),
    );
    expect(res.body).toMatchObject({
      format: "loreum-export",
      version: 1,
      project: { id: projectId, slug: "yavin-world" },
    });
    expect(
      res.body.entities.map((e: { name: string }) => e.name).sort(),
    ).toEqual(["Leia Organa", "Luke Skywalker"]);

    const luke = res.body.entities.find(
      (e: { slug: string }) => e.slug === "luke-skywalker",
    );
    expect(luke).toMatchObject({
      secrets: "Vader's son",
      names: [{ name: "Farm Boy" }],
      statuses: [{ status: "Alive" }],
      gallery: [{ imageId, isProfile: true }],
    });
    expect(luke.character).toBeTruthy();

    expect(res.body.relationships).toMatchObject([{ label: "twin" }]);
    expect(res.body.eras).toMatchObject([{ slug: "imperial-era" }]);
    expect(res.body.timelineEvents).toMatchObject([
      { name: "Battle of Yavin" },
    ]);
    expect(res.body.loreArticles).toMatchObject([{ slug: "the-force" }]);
    expect(res.body.tags).toMatchObject([{ name: "jedi" }]);
    expect(res.body.works).toMatchObject([{ slug: "a-new-hope" }]);
    expect(res.body.chapters).toMatchObject([{ title: "Tatooine" }]);
    expect(res.body.scenes).toMatchObject([{ title: "Droids" }]);
    expect(res.body.images).toEqual([
      {
        id: imageId,
        contentType: "image/png",
        byteSize: expect.any(Number),
        width: 8,
        height: 8,
        createdAt: expect.any(String),
        url: expect.stringMatching(new RegExp(`/v1/images/${imageId}$`)),
      },
    ]);
  });

  it("leaves out other projects, including the owner's own", async () => {
    const other = await createProject(owner, "Other World");
    await prisma.entity.create({
      data: {
        projectId: other.id,
        type: "CHARACTER",
        name: "Stranger",
        slug: "stranger",
        character: { create: {} },
      },
    });

    const res = await exportOf("yavin-world").expect(200);

    expect(
      res.body.entities.map((e: { name: string }) => e.name).sort(),
    ).toEqual(["Leia Organa", "Luke Skywalker"]);
  });

  it("answers 304 to an unchanged export and a new ETag after an edit", async () => {
    const first = await exportOf("yavin-world").expect(200);
    const etag = first.headers.etag as string;
    expect(etag).toBeTruthy();

    const again = await exportOf("yavin-world", {
      "If-None-Match": etag,
    }).expect(304);
    expect(again.text).toBe("");

    await prisma.entity.update({
      where: { projectId_slug: { projectId, slug: "leia-organa" } },
      data: { summary: "Princess of Alderaan" },
    });
    const changed = await exportOf("yavin-world", {
      "If-None-Match": etag,
    }).expect(200);
    expect(changed.headers.etag).not.toBe(etag);
  });

  it("refuses someone who does not own the project", async () => {
    const stranger = await signIn("stranger@example.com");

    await request(app.getHttpServer())
      .get("/v1/projects/yavin-world/export")
      .set("Cookie", stranger.cookie)
      .expect(403);
  });

  it("requires authentication", async () => {
    await request(app.getHttpServer())
      .get("/v1/projects/yavin-world/export")
      .expect(401);
  });

  describe("with a project API key", () => {
    async function readOnlyKey(slug: string): Promise<string> {
      const res = await request(app.getHttpServer())
        .post(`/v1/projects/${slug}/api-keys`)
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .send({ name: "Preservation job", permissions: "READ_ONLY" })
        .expect(201);
      return res.body.key as string;
    }

    beforeEach(async () => {
      await giveSubscription(prisma, owner.userId, "PRO");
    });

    it("lets a read-only key for the project export it", async () => {
      const key = await readOnlyKey("yavin-world");

      const res = await request(app.getHttpServer())
        .get("/v1/projects/yavin-world/export")
        .set("Authorization", `Bearer ${key}`)
        .expect(200);

      expect(res.body.project.slug).toBe("yavin-world");
    });

    it("refuses a key that belongs to another project", async () => {
      await createProject(owner, "Other World");
      const key = await readOnlyKey("other-world");

      await request(app.getHttpServer())
        .get("/v1/projects/yavin-world/export")
        .set("Authorization", `Bearer ${key}`)
        .expect(403);
    });

    it("rate limits exports far below the default limit", async () => {
      const key = await readOnlyKey("yavin-world");
      const throttleSetting = process.env.THROTTLE_DISABLED;
      process.env.THROTTLE_DISABLED = "false";
      try {
        const statuses = await Promise.all(
          Array.from({ length: 8 }, () =>
            request(app.getHttpServer())
              .get("/v1/projects/yavin-world/export")
              .set("Authorization", `Bearer ${key}`)
              .then((res) => res.status),
          ),
        );

        // 2 a second; a window boundary during the burst can allow 2 more.
        const allowed = statuses.filter((s) => s === 200).length;
        expect(allowed).toBeGreaterThanOrEqual(1);
        expect(allowed).toBeLessThanOrEqual(4);
        expect(statuses.filter((s) => s === 429)).toHaveLength(8 - allowed);
      } finally {
        process.env.THROTTLE_DISABLED = throttleSetting;
      }
    });
  });
});
