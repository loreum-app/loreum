import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

type Method = "get" | "post" | "patch" | "delete";

/**
 * Undo of tag, cast, gallery, story, and link changes. Link rows, chapters,
 * scenes, and plot points carry their world's projectId; history entries
 * recorded before that column existed hold those rows without it, and must
 * still undo.
 */
describe("Undo of tag, cast, gallery, story, and link changes (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let projectId: string;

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
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Undo Links World" })
      .expect(201);
    projectSlug = res.body.slug;
    projectId = res.body.id;
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function latestEntryId(targetId: string) {
    const entry = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId, targetId },
      orderBy: { sequence: "desc" },
      select: { id: true },
    });
    return entry.id;
  }

  function undo(entryId: string) {
    return call("post", `/history/${entryId}/undo`);
  }

  /**
   * Rewrites an entry's restore data to the form saved before these rows had
   * a projectId: the same rows without that column.
   */
  async function recordedBeforeLinkScopes(entryId: string) {
    const entry = await prisma.ledgerEntry.findUniqueOrThrow({
      where: { id: entryId },
      select: { restoreData: true },
    });
    const restore = entry.restoreData as Record<
      string,
      Record<string, Record<string, unknown>[]> | undefined
    >;
    let stripped = 0;
    for (const group of [restore.rows, restore.cascade]) {
      for (const table of [
        "entityTag",
        "loreArticleTag",
        "timelineEventEntity",
        "loreArticleEntity",
        "chapter",
        "scene",
        "plotPoint",
        "sceneCharacter",
        "sceneSetting",
        "sceneArc",
        "plotPointEntity",
        "entityImage",
      ]) {
        for (const row of group?.[table] ?? []) {
          delete row.projectId;
          stripped++;
        }
      }
    }
    // A test that strips nothing would not exercise old entries.
    expect(stripped).toBeGreaterThan(0);
    await prisma.ledgerEntry.update({
      where: { id: entryId },
      data: { restoreData: restore as Prisma.InputJsonValue },
    });
  }

  async function createCharacter(name: string, extra: object = {}) {
    const res = await call("post", "/entities", {
      type: "CHARACTER",
      name,
      ...extra,
    }).expect(201);
    return res.body as { id: string; slug: string };
  }

  async function entityTagNames(entityId: string) {
    const links = await prisma.entityTag.findMany({
      where: { entityId },
      select: { projectId: true, tag: { select: { name: true } } },
      orderBy: { tag: { name: "asc" } },
    });
    return links.map((l) => ({ projectId: l.projectId, tag: l.tag.name }));
  }

  async function createEvent(name: string, entitySlugs: string[]) {
    await call("post", "/timeline", {
      name,
      date: "1182",
      dateValue: 1182,
      entitySlugs,
    }).expect(201);
    return prisma.timelineEvent.findFirstOrThrow({
      where: { projectId, name },
      select: { id: true },
    });
  }

  async function eventLinks(timelineEventId: string) {
    return prisma.timelineEventEntity.findMany({
      where: { timelineEventId },
      select: { projectId: true, entity: { select: { slug: true } } },
      orderBy: { entity: { slug: "asc" } },
    });
  }

  async function articleLinks(loreArticleId: string) {
    const [entities, tags] = await Promise.all([
      prisma.loreArticleEntity.findMany({
        where: { loreArticleId },
        select: { projectId: true, entity: { select: { slug: true } } },
        orderBy: { entity: { slug: "asc" } },
      }),
      prisma.loreArticleTag.findMany({
        where: { loreArticleId },
        select: { projectId: true, tag: { select: { name: true } } },
        orderBy: { tag: { name: "asc" } },
      }),
    ]);
    return { entities, tags };
  }

  async function createEntity(type: string, name: string) {
    const res = await call("post", "/entities", { type, name }).expect(201);
    return res.body as { id: string; slug: string };
  }

  /**
   * A work with one chapter and one scene, set at two locations and on two
   * plotlines, with Ilsa in its cast, and a plot point about Ilsa.
   */
  async function createStory() {
    const ilsa = await createCharacter("Ilsa");
    const oren = await createCharacter("Oren");
    const harbor = await createEntity("LOCATION", "Harbor");
    const reef = await createEntity("LOCATION", "Reef");
    const rebellion = await call("post", "/storyboard/plotlines", {
      name: "Rebellion",
    }).expect(201);
    const exile = await call("post", "/storyboard/plotlines", {
      name: "Exile",
    }).expect(201);
    const work = await call("post", "/storyboard/works", {
      title: "Saltway",
      chronologicalOrder: 1,
      releaseOrder: 1,
    }).expect(201);
    const chapter = await call(
      "post",
      `/storyboard/works/${work.body.slug}/chapters`,
      { title: "Low Tide", sequenceNumber: 1 },
    ).expect(201);
    const scene = await call("post", "/storyboard/scenes", {
      chapterId: chapter.body.id,
      sequenceNumber: 1,
      characterSlugs: [ilsa.slug],
      locationSlugs: [harbor.slug, reef.slug],
      plotlineSlugs: [rebellion.body.slug, exile.body.slug],
    }).expect(201);
    const point = await call(
      "post",
      `/storyboard/plotlines/${rebellion.body.slug}/points`,
      { title: "Trench run", entitySlugs: [ilsa.slug] },
    ).expect(201);
    return {
      ilsa,
      oren,
      harbor,
      reef,
      rebellion: rebellion.body as { id: string; slug: string },
      exile: exile.body as { id: string; slug: string },
      work: work.body as { id: string; slug: string },
      chapter: chapter.body as { id: string },
      scene: scene.body as { id: string },
      point: point.body as { id: string },
    };
  }

  /** The scene's stored links, with the world each row names. */
  async function sceneLinks(sceneId: string) {
    const [characters, settings, arcs] = await Promise.all([
      prisma.sceneCharacter.findMany({
        where: { sceneId },
        select: { projectId: true, entityId: true, isPov: true },
      }),
      prisma.sceneSetting.findMany({
        where: { sceneId },
        select: { projectId: true, entityId: true, position: true },
      }),
      prisma.sceneArc.findMany({
        where: { sceneId },
        select: { projectId: true, plotlineId: true, position: true },
      }),
    ]);
    return { characters, settings, arcs };
  }

  async function uploadedImage(name: string) {
    return prisma.image.create({
      data: {
        projectId,
        storageKey: `undo-links/${name}.png`,
        contentType: "image/png",
        byteSize: 1,
        width: 1,
        height: 1,
      },
    });
  }

  describe("entries recorded with link scopes", () => {
    it("puts back an entity's earlier tags when a tag change is undone", async () => {
      const ilsa = await createCharacter("Ilsa", { tags: ["Navigator"] });
      await call("patch", `/entities/${ilsa.slug}`, {
        tags: ["Exile", "Captain"],
      }).expect(200);

      await undo(await latestEntryId(ilsa.id)).expect(200);

      expect(await entityTagNames(ilsa.id)).toEqual([
        { projectId, tag: "Navigator" },
      ]);
    });

    it("puts back a scene's earlier cast when a cast change is undone", async () => {
      const ilsa = await createCharacter("Ilsa");
      const oren = await createCharacter("Oren");
      const work = await call("post", "/storyboard/works", {
        title: "Saltway",
        chronologicalOrder: 1,
        releaseOrder: 1,
      }).expect(201);
      const chapter = await call(
        "post",
        `/storyboard/works/${work.body.slug}/chapters`,
        { title: "Low Tide", sequenceNumber: 1 },
      ).expect(201);
      const scene = await call("post", "/storyboard/scenes", {
        chapterId: chapter.body.id,
        sequenceNumber: 1,
        characterSlugs: [ilsa.slug],
      }).expect(201);
      await call("patch", `/storyboard/scenes/${scene.body.id}`, {
        characterSlugs: [oren.slug],
      }).expect(200);

      await undo(await latestEntryId(scene.body.id)).expect(200);

      expect(
        await prisma.sceneCharacter.findMany({
          where: { sceneId: scene.body.id },
          select: { entityId: true, isPov: true },
        }),
      ).toEqual([{ entityId: ilsa.id, isPov: false }]);
    });
  });

  describe("entries recorded before links carried their world", () => {
    it("puts back an entity's earlier tags", async () => {
      const ilsa = await createCharacter("Ilsa", { tags: ["Navigator"] });
      await call("patch", `/entities/${ilsa.slug}`, {
        tags: ["Exile"],
      }).expect(200);
      const entryId = await latestEntryId(ilsa.id);
      await recordedBeforeLinkScopes(entryId);

      await undo(entryId).expect(200);

      expect(await entityTagNames(ilsa.id)).toEqual([
        { projectId, tag: "Navigator" },
      ]);
    });

    it("puts back the entities of a timeline event", async () => {
      const ilsa = await createCharacter("Ilsa");
      const oren = await createCharacter("Oren");
      const event = await createEvent("The Survey", [ilsa.slug]);
      await call("patch", `/timeline/${event.id}`, {
        entitySlugs: [oren.slug],
      }).expect(200);
      const entryId = await latestEntryId(event.id);
      await recordedBeforeLinkScopes(entryId);

      await undo(entryId).expect(200);

      expect(await eventLinks(event.id)).toEqual([
        { projectId, entity: { slug: ilsa.slug } },
      ]);
    });

    it("puts back the entities and tags of a lore article", async () => {
      const ilsa = await createCharacter("Ilsa");
      const oren = await createCharacter("Oren");
      const created = await call("post", "/lore", {
        title: "The Flood of Glass",
        content: "The sea rose.",
        entitySlugs: [ilsa.slug],
        tags: ["Myth"],
      }).expect(201);
      await call("patch", `/lore/${created.body.slug}`, {
        entitySlugs: [oren.slug],
        tags: ["History"],
      }).expect(200);
      const entryId = await latestEntryId(created.body.id);
      await recordedBeforeLinkScopes(entryId);

      await undo(entryId).expect(200);

      expect(await articleLinks(created.body.id)).toEqual({
        entities: [{ projectId, entity: { slug: ilsa.slug } }],
        tags: [{ projectId, tag: { name: "Myth" } }],
      });
    });

    it("restores a deleted entity with its tags, event links, and lore links", async () => {
      const ilsa = await createCharacter("Ilsa", { tags: ["Navigator"] });
      const event = await createEvent("The Survey", [ilsa.slug]);
      const article = await call("post", "/lore", {
        title: "The Flood of Glass",
        content: "The sea rose.",
        entitySlugs: [ilsa.slug],
      }).expect(201);
      await call("delete", `/entities/${ilsa.slug}`).expect(204);
      const entryId = await latestEntryId(ilsa.id);
      await recordedBeforeLinkScopes(entryId);

      await undo(entryId).expect(200);

      expect(await entityTagNames(ilsa.id)).toEqual([
        { projectId, tag: "Navigator" },
      ]);
      expect(await eventLinks(event.id)).toEqual([
        { projectId, entity: { slug: ilsa.slug } },
      ]);
      expect((await articleLinks(article.body.id)).entities).toEqual([
        { projectId, entity: { slug: ilsa.slug } },
      ]);
    });

    it("restores a deleted tag on the entities and articles that had it", async () => {
      const ilsa = await createCharacter("Ilsa", { tags: ["Navigator"] });
      const article = await call("post", "/lore", {
        title: "The Flood of Glass",
        content: "The sea rose.",
        tags: ["Navigator"],
      }).expect(201);
      const tag = await prisma.tag.findFirstOrThrow({
        where: { projectId, name: "Navigator" },
        select: { id: true },
      });
      await call("delete", "/tags/Navigator").expect(204);
      const entryId = await latestEntryId(tag.id);
      await recordedBeforeLinkScopes(entryId);

      await undo(entryId).expect(200);

      expect(await entityTagNames(ilsa.id)).toEqual([
        { projectId, tag: "Navigator" },
      ]);
      expect((await articleLinks(article.body.id)).tags).toEqual([
        { projectId, tag: { name: "Navigator" } },
      ]);
    });

    it("puts back a scene's earlier cast, locations, and plotlines", async () => {
      const story = await createStory();
      await call("patch", `/storyboard/scenes/${story.scene.id}`, {
        characterSlugs: [story.oren.slug],
        locationSlugs: [story.reef.slug],
        plotlineSlugs: [story.exile.slug],
      }).expect(200);
      const entryId = await latestEntryId(story.scene.id);
      await recordedBeforeLinkScopes(entryId);

      await undo(entryId).expect(200);

      expect(await sceneLinks(story.scene.id)).toEqual({
        characters: [{ projectId, entityId: story.ilsa.id, isPov: false }],
        settings: [{ projectId, entityId: story.reef.id, position: 0 }],
        arcs: [{ projectId, plotlineId: story.exile.id, position: 0 }],
      });
    });

    it("puts back the entities of a plot point", async () => {
      const story = await createStory();
      await call("patch", `/storyboard/points/${story.point.id}`, {
        entitySlugs: [story.oren.slug],
      }).expect(200);
      const entryId = await latestEntryId(story.point.id);
      await recordedBeforeLinkScopes(entryId);

      await undo(entryId).expect(200);

      expect(
        await prisma.plotPointEntity.findMany({
          where: { plotPointId: story.point.id },
          select: { projectId: true, entityId: true },
        }),
      ).toEqual([{ projectId, entityId: story.ilsa.id }]);
    });

    it("puts back an image removed from a gallery", async () => {
      const ilsa = await createCharacter("Ilsa");
      const image = await uploadedImage("ilsa");
      await call("post", `/entities/${ilsa.slug}/images`, {
        imageId: image.id,
      }).expect(201);
      await call("delete", `/entities/${ilsa.slug}/images/${image.id}`).expect(
        200,
      );
      const entryId = await latestEntryId(ilsa.id);
      await recordedBeforeLinkScopes(entryId);

      await undo(entryId).expect(200);

      expect(
        await prisma.entityImage.findMany({
          where: { entityId: ilsa.id },
          select: { projectId: true, imageId: true, isProfile: true },
        }),
      ).toEqual([{ projectId, imageId: image.id, isProfile: true }]);
    });

    it("restores a deleted entity with its gallery, scene appearances, and plot point links", async () => {
      const story = await createStory();
      const image = await uploadedImage("ilsa");
      await call("post", `/entities/${story.ilsa.slug}/images`, {
        imageId: image.id,
      }).expect(201);
      await call("delete", `/entities/${story.ilsa.slug}`).expect(204);
      const entryId = await latestEntryId(story.ilsa.id);
      await recordedBeforeLinkScopes(entryId);

      await undo(entryId).expect(200);

      expect(
        await Promise.all([
          prisma.entityImage.findMany({
            where: { entityId: story.ilsa.id },
            select: { projectId: true, imageId: true },
          }),
          prisma.sceneCharacter.findMany({
            where: { entityId: story.ilsa.id },
            select: { projectId: true, sceneId: true },
          }),
          prisma.plotPointEntity.findMany({
            where: { entityId: story.ilsa.id },
            select: { projectId: true, plotPointId: true },
          }),
        ]),
      ).toEqual([
        [{ projectId, imageId: image.id }],
        [{ projectId, sceneId: story.scene.id }],
        [{ projectId, plotPointId: story.point.id }],
      ]);
    });

    it("restores a deleted location in the scenes that listed it", async () => {
      const story = await createStory();
      await call("delete", `/entities/${story.reef.slug}`).expect(204);
      const entryId = await latestEntryId(story.reef.id);
      await recordedBeforeLinkScopes(entryId);

      await undo(entryId).expect(200);

      expect((await sceneLinks(story.scene.id)).settings).toEqual([
        { projectId, entityId: story.reef.id, position: 0 },
      ]);
    });

    it("restores a deleted work with its chapters, scenes, and scene links", async () => {
      const story = await createStory();
      await call("delete", `/storyboard/works/${story.work.slug}`).expect(204);
      const entryId = await latestEntryId(story.work.id);
      await recordedBeforeLinkScopes(entryId);

      await undo(entryId).expect(200);

      expect(
        await Promise.all([
          prisma.chapter.findMany({
            where: { workId: story.work.id },
            select: { id: true, projectId: true },
          }),
          prisma.scene.findMany({
            where: { chapterId: story.chapter.id },
            select: { id: true, projectId: true },
          }),
        ]),
      ).toEqual([
        [{ id: story.chapter.id, projectId }],
        [{ id: story.scene.id, projectId }],
      ]);
      expect(await sceneLinks(story.scene.id)).toEqual({
        characters: [{ projectId, entityId: story.ilsa.id, isPov: false }],
        settings: [{ projectId, entityId: story.reef.id, position: 0 }],
        arcs: [{ projectId, plotlineId: story.exile.id, position: 0 }],
      });
    });

    it("restores a deleted plotline with its plot points and scene links", async () => {
      const story = await createStory();
      await call("delete", `/storyboard/plotlines/${story.exile.slug}`).expect(
        204,
      );
      const exileEntry = await latestEntryId(story.exile.id);
      await recordedBeforeLinkScopes(exileEntry);
      await undo(exileEntry).expect(200);

      await call(
        "delete",
        `/storyboard/plotlines/${story.rebellion.slug}`,
      ).expect(204);
      const rebellionEntry = await latestEntryId(story.rebellion.id);
      await recordedBeforeLinkScopes(rebellionEntry);
      await undo(rebellionEntry).expect(200);

      expect(
        await Promise.all([
          prisma.plotPoint.findMany({
            where: { plotlineId: story.rebellion.id },
            select: { id: true, projectId: true },
          }),
          prisma.plotPointEntity.findMany({
            where: { plotPointId: story.point.id },
            select: { projectId: true, entityId: true },
          }),
        ]),
      ).toEqual([
        [{ id: story.point.id, projectId }],
        [{ projectId, entityId: story.ilsa.id }],
      ]);
      expect((await sceneLinks(story.scene.id)).arcs).toEqual([
        { projectId, plotlineId: story.exile.id, position: 0 },
      ]);
    });
  });
});
