import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";

/**
 * Links (tags, event and lore entities, scene casts, plot point entities,
 * relationships) only ever join records of one world. The application
 * resolves every reference inside the caller's world, and for tag, timeline,
 * lore, and relationship links the database refuses a row that joins two
 * worlds.
 */
describe("Links between records stay inside one world (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;

  interface World {
    id: string;
    mcp: TestMcpClient;
  }
  let home: World;
  let other: World;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  async function createWorld(email: string, name: string): Promise<World> {
    const { user } = await createAuthenticatedUser(prisma, module, { email });
    const project = await module.get(ProjectsService).create(user.id, { name });
    const key = await module.get(ApiKeysService).create(project.id, user.id, {
      name: "rw",
      permissions: "READ_WRITE",
    });
    return {
      id: project.id,
      mcp: new TestMcpClient(app, `/v1/mcp/${project.slug}`, key.key),
    };
  }

  async function write<T>(
    world: World,
    tool: string,
    args: object,
  ): Promise<T> {
    const res = await world.mcp.run<T>(tool, args);
    expect(res.ok, res.text).toBe(true);
    return res.data;
  }

  async function refused(world: World, tool: string, args: object) {
    const res = await world.mcp.run<{ error: string }>(tool, args);
    expect(res.ok).toBe(false);
    return res.data;
  }

  /** One of each record that can be linked, all linked to the character. */
  async function populate(world: World, prefix: string) {
    const character = await write<{ id: string; slug: string }>(
      world,
      "create_entity",
      { type: "CHARACTER", name: `${prefix} Ilsa`, tags: ["Navigator"] },
    );
    const event = await write<{ id: string }>(world, "create_timeline_event", {
      name: `${prefix} Survey`,
      date: "1182",
      entitySlugs: [character.slug],
    });
    const article = await write<{ id: string; slug: string }>(
      world,
      "create_lore_article",
      {
        title: `${prefix} Flood`,
        content: "The sea rose.",
        entitySlugs: [character.slug],
        tags: ["Navigator"],
      },
    );
    const work = await write<{ slug: string }>(world, "create_work", {
      title: `${prefix} Saltway`,
    });
    const chapter = await write<{ id: string }>(world, "create_chapter", {
      workSlug: work.slug,
      title: "Low Tide",
    });
    const scene = await write<{ id: string }>(world, "create_scene", {
      chapterId: chapter.id,
      characterSlugs: [character.slug],
    });
    const plotline = await write<{ slug: string }>(world, "create_plotline", {
      name: `${prefix} Rebellion`,
    });
    const point = await write<{ id: string }>(world, "create_plot_point", {
      plotlineSlug: plotline.slug,
      title: "Trench run",
      entitySlugs: [character.slug],
    });
    const tag = await prisma.tag.findFirstOrThrow({
      where: { projectId: world.id, name: "Navigator" },
      select: { id: true },
    });
    return { character, event, article, scene, point, tag };
  }

  type Populated = Awaited<ReturnType<typeof populate>>;
  let homeRecords: Populated;
  let otherRecords: Populated;

  beforeEach(async () => {
    await cleanDatabase(prisma);
    home = await createWorld("home@example.com", "Home World");
    other = await createWorld("other@example.com", "Other World");
    homeRecords = await populate(home, "Home");
    otherRecords = await populate(other, "Other");
  });

  describe("the database", () => {
    it("refuses a tag link between an entity and a tag of another world", async () => {
      await expect(
        prisma.entityTag.create({
          data: {
            projectId: home.id,
            entityId: homeRecords.character.id,
            tagId: otherRecords.tag.id,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses a tag link that names a world neither record is in", async () => {
      const exile = await prisma.tag.create({
        data: { projectId: other.id, name: "Exile" },
      });
      await expect(
        prisma.entityTag.create({
          data: {
            projectId: home.id,
            entityId: otherRecords.character.id,
            tagId: exile.id,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses a lore tag link between an article and a tag of another world", async () => {
      await expect(
        prisma.loreArticleTag.create({
          data: {
            projectId: home.id,
            loreArticleId: homeRecords.article.id,
            tagId: otherRecords.tag.id,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses linking a timeline event to an entity of another world", async () => {
      await expect(
        prisma.timelineEventEntity.create({
          data: {
            projectId: home.id,
            timelineEventId: homeRecords.event.id,
            entityId: otherRecords.character.id,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses linking a lore article to an entity of another world", async () => {
      await expect(
        prisma.loreArticleEntity.create({
          data: {
            projectId: home.id,
            loreArticleId: homeRecords.article.id,
            entityId: otherRecords.character.id,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses a relationship whose target is in another world", async () => {
      await expect(
        prisma.relationship.create({
          data: {
            projectId: home.id,
            sourceEntityId: homeRecords.character.id,
            targetEntityId: otherRecords.character.id,
            label: "Rival",
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });
  });

  describe("MCP writes", () => {
    it("refuses linking a timeline event of another world", async () => {
      expect(
        await refused(home, "update_timeline_event", {
          eventId: otherRecords.event.id,
          entitySlugs: [],
        }),
      ).toEqual({ error: "Timeline event not found" });
      expect(
        await prisma.timelineEventEntity.count({
          where: { timelineEventId: otherRecords.event.id },
        }),
      ).toBe(1);
    });

    it("refuses linking an event to an entity only another world has", async () => {
      expect(
        await refused(home, "update_timeline_event", {
          eventId: homeRecords.event.id,
          entitySlugs: [otherRecords.character.slug],
        }),
      ).toEqual({
        error: `entitySlugs contains unknown entity slug: "${otherRecords.character.slug}".`,
      });
    });

    it("refuses linking a lore article to an entity only another world has", async () => {
      expect(
        await refused(home, "update_lore_article", {
          articleSlug: homeRecords.article.slug,
          entitySlugs: [otherRecords.character.slug],
        }),
      ).toEqual({
        error: `entitySlugs contains unknown entity slug: "${otherRecords.character.slug}".`,
      });
    });

    it("refuses changing the cast of a scene in another world", async () => {
      expect(
        await refused(home, "update_scene", {
          sceneId: otherRecords.scene.id,
          characterSlugs: [],
        }),
      ).toEqual({ error: "Scene not found" });
      expect(
        await prisma.sceneCharacter.count({
          where: { sceneId: otherRecords.scene.id },
        }),
      ).toBe(1);
    });

    it("refuses casting a character only another world has", async () => {
      expect(
        await refused(home, "update_scene", {
          sceneId: homeRecords.scene.id,
          characterSlugs: [otherRecords.character.slug],
        }),
      ).toEqual({
        error: `characterSlugs contains unknown entity slug: "${otherRecords.character.slug}".`,
      });
    });

    it("refuses changing the entities of a plot point in another world", async () => {
      expect(
        await refused(home, "update_plot_point", {
          plotPointId: otherRecords.point.id,
          entitySlugs: [],
        }),
      ).toEqual({ error: "Plot point not found" });
      expect(
        await prisma.plotPointEntity.count({
          where: { plotPointId: otherRecords.point.id },
        }),
      ).toBe(1);
    });

    it("refuses a relationship to an entity only another world has", async () => {
      expect(
        await refused(home, "create_relationship", {
          sourceEntitySlug: homeRecords.character.slug,
          targetEntitySlug: otherRecords.character.slug,
          label: "Rival",
          targetLabel: "Rival",
        }),
      ).toEqual({ error: "Entity not found" });
    });

    it("tags an entity with its own world's tag when another world has a tag of that name", async () => {
      await write(home, "update_entity", {
        entitySlug: homeRecords.character.slug,
        tags: ["Navigator", "Exile"],
      });

      const links = await prisma.entityTag.findMany({
        where: { entityId: homeRecords.character.id },
        select: { projectId: true, tag: { select: { projectId: true } } },
      });
      expect(links).toEqual([
        { projectId: home.id, tag: { projectId: home.id } },
        { projectId: home.id, tag: { projectId: home.id } },
      ]);
    });
  });

  describe("deleting a linked record", () => {
    it("removes the deleted character's links and relationships, and nothing of the other world", async () => {
      const oren = await write<{ slug: string }>(home, "create_entity", {
        type: "CHARACTER",
        name: "Oren",
      });
      await write(home, "create_relationship", {
        sourceEntitySlug: homeRecords.character.slug,
        targetEntitySlug: oren.slug,
        label: "Mentor of",
        targetLabel: "Student of",
      });

      await write(home, "delete_entity", {
        entitySlug: homeRecords.character.slug,
      });

      const entityId = homeRecords.character.id;
      expect(
        await Promise.all([
          prisma.entityTag.count({ where: { entityId } }),
          prisma.timelineEventEntity.count({ where: { entityId } }),
          prisma.loreArticleEntity.count({ where: { entityId } }),
          prisma.sceneCharacter.count({ where: { entityId } }),
          prisma.plotPointEntity.count({ where: { entityId } }),
          prisma.relationship.count({ where: { projectId: home.id } }),
        ]),
      ).toEqual([0, 0, 0, 0, 0, 0]);
      expect(
        await prisma.entityTag.count({
          where: { entityId: otherRecords.character.id },
        }),
      ).toBe(1);
    });

    it("removes a deleted tag from the entities and articles that had it", async () => {
      await write(home, "delete_tag", { tag: "Navigator" });

      const tagId = homeRecords.tag.id;
      expect(
        await Promise.all([
          prisma.entityTag.count({ where: { tagId } }),
          prisma.loreArticleTag.count({ where: { tagId } }),
        ]),
      ).toEqual([0, 0]);
    });

    it("removes the links of a deleted timeline event and lore article", async () => {
      await write(home, "delete_timeline_event", {
        eventId: homeRecords.event.id,
      });
      await write(home, "delete_lore_article", {
        articleSlug: homeRecords.article.slug,
      });

      expect(
        await Promise.all([
          prisma.timelineEventEntity.count({
            where: { timelineEventId: homeRecords.event.id },
          }),
          prisma.loreArticleEntity.count({
            where: { loreArticleId: homeRecords.article.id },
          }),
          prisma.loreArticleTag.count({
            where: { loreArticleId: homeRecords.article.id },
          }),
        ]),
      ).toEqual([0, 0, 0]);
    });
  });
});
