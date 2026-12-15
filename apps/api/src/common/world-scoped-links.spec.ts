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
 * Links (tags, event and lore entities, scene casts, locations and plotlines,
 * plot point entities, gallery images, relationships) only ever join records
 * of one world. The application resolves every reference inside the caller's
 * world, and the database refuses a row that joins two worlds.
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
    const harbor = await write<{ id: string; slug: string }>(
      world,
      "create_entity",
      { type: "LOCATION", name: `${prefix} Harbor` },
    );
    const reef = await write<{ id: string; slug: string }>(
      world,
      "create_entity",
      { type: "LOCATION", name: `${prefix} Reef` },
    );
    const work = await write<{ id: string; slug: string }>(
      world,
      "create_work",
      { title: `${prefix} Saltway` },
    );
    const chapter = await write<{ id: string }>(world, "create_chapter", {
      workSlug: work.slug,
      title: "Low Tide",
    });
    const plotline = await write<{ id: string; slug: string }>(
      world,
      "create_plotline",
      { name: `${prefix} Rebellion` },
    );
    const subplot = await write<{ id: string; slug: string }>(
      world,
      "create_plotline",
      { name: `${prefix} Exile` },
    );
    const scene = await write<{ id: string }>(world, "create_scene", {
      chapterId: chapter.id,
      characterSlugs: [character.slug],
      locationSlugs: [harbor.slug, reef.slug],
      plotlineSlugs: [plotline.slug, subplot.slug],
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
    const image = await prisma.image.create({
      data: {
        projectId: world.id,
        storageKey: `${prefix}/portrait.png`,
        contentType: "image/png",
        byteSize: 1,
        width: 1,
        height: 1,
      },
    });
    await prisma.entityImage.create({
      data: {
        projectId: world.id,
        entityId: character.id,
        imageId: image.id,
        position: 0,
      },
    });
    return {
      character,
      event,
      article,
      harbor,
      reef,
      work,
      chapter,
      plotline,
      subplot,
      scene,
      point,
      tag,
      image,
    };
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

    it("refuses casting a character of another world in a scene", async () => {
      await expect(
        prisma.sceneCharacter.create({
          data: {
            projectId: home.id,
            sceneId: homeRecords.scene.id,
            entityId: otherRecords.character.id,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses a scene location of another world", async () => {
      await expect(
        prisma.sceneSetting.create({
          data: {
            projectId: home.id,
            sceneId: homeRecords.scene.id,
            entityId: otherRecords.harbor.id,
            position: 1,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses a scene plotline of another world", async () => {
      await expect(
        prisma.sceneArc.create({
          data: {
            projectId: home.id,
            sceneId: homeRecords.scene.id,
            plotlineId: otherRecords.plotline.id,
            position: 1,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses linking a plot point to an entity of another world", async () => {
      await expect(
        prisma.plotPointEntity.create({
          data: {
            projectId: home.id,
            plotPointId: homeRecords.point.id,
            entityId: otherRecords.character.id,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses a gallery image uploaded to another world", async () => {
      await expect(
        prisma.entityImage.create({
          data: {
            projectId: home.id,
            entityId: homeRecords.character.id,
            imageId: otherRecords.image.id,
            position: 1,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses an account image, such as an avatar, in a gallery", async () => {
      const owner = await prisma.project.findUniqueOrThrow({
        where: { id: home.id },
        select: { ownerId: true },
      });
      const avatar = await prisma.image.create({
        data: {
          accountOwnerId: owner.ownerId,
          storageKey: "accounts/avatar.png",
          contentType: "image/png",
          byteSize: 1,
          width: 1,
          height: 1,
        },
      });
      await expect(
        prisma.entityImage.create({
          data: {
            projectId: home.id,
            entityId: homeRecords.character.id,
            imageId: avatar.id,
            position: 1,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses a chapter that names another world than its work's", async () => {
      await expect(
        prisma.chapter.create({
          data: {
            projectId: other.id,
            workId: homeRecords.work.id,
            title: "Stray",
            sequenceNumber: 2,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses a scene that names another world than its chapter's", async () => {
      await expect(
        prisma.scene.create({
          data: {
            projectId: other.id,
            chapterId: homeRecords.chapter.id,
            sequenceNumber: 2,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses a plot point that names another world than its plotline's", async () => {
      await expect(
        prisma.plotPoint.create({
          data: {
            projectId: other.id,
            plotlineId: homeRecords.plotline.id,
            sequenceNumber: 2,
            title: "Stray",
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses an old address of one world that leads to an entity of another", async () => {
      await expect(
        prisma.entityFormerSlug.create({
          data: {
            projectId: home.id,
            slug: "old-ilsa",
            entityId: otherRecords.character.id,
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
    });

    it("refuses a reference row whose source record is in another world", async () => {
      await expect(
        prisma.contentReference.create({
          data: {
            projectId: home.id,
            sourceModel: "Scene",
            sourceId: otherRecords.scene.id,
            sceneId: otherRecords.scene.id,
            field: "description",
            position: 0,
            target: "Ilsa",
            targetKey: "ilsa",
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
          prisma.entityImage.count({ where: { entityId } }),
          prisma.relationship.count({ where: { projectId: home.id } }),
        ]),
      ).toEqual([0, 0, 0, 0, 0, 0, 0]);
      expect(
        await Promise.all([
          prisma.entityTag.count({
            where: { entityId: otherRecords.character.id },
          }),
          prisma.entityImage.count({
            where: { entityId: otherRecords.character.id },
          }),
        ]),
      ).toEqual([1, 1]);
    });

    it("removes a deleted location from the scenes that list it", async () => {
      await write(home, "delete_entity", { entitySlug: homeRecords.reef.slug });

      expect(
        await prisma.sceneSetting.findMany({
          where: { sceneId: homeRecords.scene.id },
        }),
      ).toEqual([]);
      expect(
        await prisma.sceneSetting.count({
          where: { sceneId: otherRecords.scene.id },
        }),
      ).toBe(1);
    });

    it("removes a deleted plotline from scenes, with its plot points and their links", async () => {
      await write(home, "delete_plotline", {
        plotlineSlug: homeRecords.subplot.slug,
      });
      await write(home, "delete_plotline", {
        plotlineSlug: homeRecords.plotline.slug,
      });

      expect(
        await Promise.all([
          prisma.sceneArc.count({ where: { sceneId: homeRecords.scene.id } }),
          prisma.plotPoint.count({ where: { projectId: home.id } }),
          prisma.plotPointEntity.count({ where: { projectId: home.id } }),
          prisma.plotPoint.count({ where: { projectId: other.id } }),
        ]),
      ).toEqual([0, 0, 0, 1]);
    });

    it("removes a deleted work's chapters, scenes, and scene links", async () => {
      await write(home, "delete_work", { workSlug: homeRecords.work.slug });

      expect(
        await Promise.all([
          prisma.chapter.count({ where: { projectId: home.id } }),
          prisma.scene.count({ where: { projectId: home.id } }),
          prisma.sceneCharacter.count({ where: { projectId: home.id } }),
          prisma.sceneSetting.count({ where: { projectId: home.id } }),
          prisma.sceneArc.count({ where: { projectId: home.id } }),
          prisma.scene.count({ where: { projectId: other.id } }),
        ]),
      ).toEqual([0, 0, 0, 0, 0, 1]);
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
