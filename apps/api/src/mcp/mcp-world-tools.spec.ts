import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { WorldAccessService } from "../world-access/world-access.service";

/**
 * Write tools for eras, the storyboard, lore categories, tags, organization
 * membership, and the world credit. Every write goes to the world's history
 * under the API key, and every delete can be undone from there.
 */
describe("MCP world editing tools (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let projectId: string;
  let keyId: string;
  let ownerId: string;
  let rw: TestMcpClient;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const { user } = await createAuthenticatedUser(prisma, module, {
      email: "mcp-world-tools@example.com",
    });
    const project = await module
      .get(ProjectsService)
      .create(user.id, { name: "Editing World" });
    projectId = project.id;
    ownerId = user.id;
    const key = await module.get(ApiKeysService).create(project.id, user.id, {
      name: "rw",
      permissions: "READ_WRITE",
    });
    keyId = key.id;
    rw = new TestMcpClient(app, `/v1/mcp/${project.slug}`, key.key);
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  /** Calls a tool that must succeed and returns its parsed result. */
  async function write<T>(name: string, args: object): Promise<T> {
    const res = await rw.run<T>(name, args);
    expect(res.ok, res.text).toBe(true);
    return res.data;
  }

  /** Calls a tool that must fail and returns its error message. */
  async function refused(name: string, args: object): Promise<string> {
    const res = await rw.run<{ error?: string }>(name, args);
    expect(res.ok).toBe(false);
    return res.data.error ?? res.text;
  }

  /** The history entries of one operation on a record. */
  function entries(targetId: string, operation: string) {
    return prisma.ledgerEntry.findMany({
      where: { projectId, targetId, operation: operation as "DELETE" },
      select: { id: true, targetModel: true, actorType: true, actorId: true },
    });
  }

  /** Asserts the write was recorded once under the API key; returns its entry id. */
  async function recordedOnce(
    targetModel: string,
    targetId: string,
    operation: string,
  ): Promise<string> {
    const found = await entries(targetId, operation);
    expect(found).toEqual([
      {
        id: expect.any(String),
        targetModel,
        actorType: "api_key",
        actorId: keyId,
      },
    ]);
    return found[0]!.id;
  }

  async function undo(entryId: string) {
    const viewer = await module
      .get(WorldAccessService)
      .resolveById(projectId, { userId: ownerId }, "write");
    return module
      .get(AuditLedgerService)
      .undo(viewer, entryId, { type: "api_key", id: keyId });
  }

  describe("eras", () => {
    it("renames an era and moves its end, giving it a new slug", async () => {
      const era = await write<{ id: string; slug: string }>("create_era", {
        name: "Long Peace",
        startDate: 2100,
        endDate: 2150,
      });

      const updated = await write("update_era", {
        eraSlug: era.slug,
        name: "Short Peace",
        endDate: 2110,
        color: "#22c55e",
      });

      expect(updated).toEqual({
        id: era.id,
        name: "Short Peace",
        slug: "short-peace",
        color: "#22c55e",
        startDate: 2100,
        endDate: 2110,
        sortOrder: 0,
        secret: false,
      });
      await recordedOnce("Era", era.id, "UPDATE");
    });

    it("refuses to make an era end before it starts", async () => {
      const era = await write<{ slug: string }>("create_era", {
        name: "Dawn",
        startDate: 100,
        endDate: 200,
      });

      expect(
        await refused("update_era", { eraSlug: era.slug, endDate: 50 }),
      ).toBe("An era can't end before it starts.");
      expect(
        await prisma.era.findFirstOrThrow({ select: { endDate: true } }),
      ).toEqual({ endDate: 200 });
    });

    it("deletes an era but keeps its events, and undo puts the events back in it", async () => {
      const era = await write<{ id: string; slug: string }>("create_era", {
        name: "Reconstruction",
        startDate: 2040,
        endDate: 2045,
      });
      const event = await write<{ id: string }>("create_timeline_event", {
        name: "Founding",
        date: "2041-03-31",
        eraSlug: era.slug,
      });

      const res = await rw.run("delete_era", { eraSlug: era.slug });
      expect(res.text).toBe('Deleted era "reconstruction".');
      expect(await prisma.era.count()).toBe(0);
      expect(
        await prisma.timelineEvent.findUniqueOrThrow({
          where: { id: event.id },
          select: { name: true, date: true, eraId: true },
        }),
      ).toEqual({ name: "Founding", date: "2041-03-31", eraId: null });

      await undo(await recordedOnce("Era", era.id, "DELETE"));

      expect(
        await prisma.era.findUniqueOrThrow({
          where: { id: era.id },
          select: { name: true, startDate: true, endDate: true },
        }),
      ).toEqual({ name: "Reconstruction", startDate: 2040, endDate: 2045 });
      expect(
        await prisma.timelineEvent.findUniqueOrThrow({
          where: { id: event.id },
          select: { eraId: true },
        }),
      ).toEqual({ eraId: era.id });
    });

    it("reports an unknown era slug as not found", async () => {
      expect(await refused("delete_era", { eraSlug: "no-such-era" })).toBe(
        "Era not found",
      );
      expect(
        await refused("update_era", { eraSlug: "no-such-era", name: "X" }),
      ).toBe("Era not found");
    });
  });

  describe("storyboard", () => {
    async function workWithScene() {
      const work = await write<{ id: string; slug: string }>("create_work", {
        title: "The First Book",
      });
      const chapter = await write<{ id: string }>("create_chapter", {
        workSlug: work.slug,
        title: "Arrival",
      });
      const scene = await write<{ id: string }>("create_scene", {
        chapterId: chapter.id,
        title: "The Docks",
        content: "Rain fell on the docks.",
      });
      return { work, chapter, scene };
    }

    it("renames a plotline and sets its thematic statement", async () => {
      const plotline = await write<{ id: string; slug: string }>(
        "create_plotline",
        { name: "The Heist", description: "Stealing the crown." },
      );

      const updated = await write<Record<string, unknown>>("update_plotline", {
        plotlineSlug: plotline.slug,
        name: "The Long Heist",
        thematicStatement: "Greed costs more than it takes.",
      });

      expect(updated).toMatchObject({
        id: plotline.id,
        name: "The Long Heist",
        slug: "the-long-heist",
        description: "Stealing the crown.",
        thematicStatement: "Greed costs more than it takes.",
      });
      await recordedOnce("Plotline", plotline.id, "UPDATE");
    });

    it("deletes a plotline with its plot points, frees its subplots, and undo restores all of it", async () => {
      const plotline = await write<{ id: string; slug: string }>(
        "create_plotline",
        { name: "The Heist" },
      );
      const subplot = await write<{ id: string }>("create_plotline", {
        name: "The Getaway",
        parentPlotlineSlug: plotline.slug,
      });
      const point = await write<{ id: string }>("create_plot_point", {
        plotlineSlug: plotline.slug,
        title: "The vault opens",
      });

      const res = await rw.run("delete_plotline", {
        plotlineSlug: plotline.slug,
      });
      expect(res.text).toBe('Deleted plotline "the-heist".');
      expect(
        await prisma.plotline.findMany({
          select: { id: true, parentPlotlineId: true },
        }),
      ).toEqual([{ id: subplot.id, parentPlotlineId: null }]);
      expect(await prisma.plotPoint.count()).toBe(0);

      await undo(await recordedOnce("Plotline", plotline.id, "DELETE"));

      expect(
        await prisma.plotline.findUniqueOrThrow({
          where: { id: subplot.id },
          select: { parentPlotlineId: true },
        }),
      ).toEqual({ parentPlotlineId: plotline.id });
      expect(
        await prisma.plotPoint.findMany({
          select: { id: true, title: true, plotlineId: true },
        }),
      ).toEqual([
        { id: point.id, title: "The vault opens", plotlineId: plotline.id },
      ]);
    });

    it("deletes a plot point and undo restores it in its plotline", async () => {
      const plotline = await write<{ id: string; slug: string }>(
        "create_plotline",
        { name: "The Heist" },
      );
      const point = await write<{ id: string }>("create_plot_point", {
        plotlineSlug: plotline.slug,
        title: "The vault opens",
        label: "midpoint",
      });

      const res = await rw.run("delete_plot_point", { plotPointId: point.id });
      expect(res.text).toBe(`Deleted plot point ${point.id}.`);
      expect(await prisma.plotPoint.count()).toBe(0);

      await undo(await recordedOnce("PlotPoint", point.id, "DELETE"));

      expect(
        await prisma.plotPoint.findMany({
          select: {
            id: true,
            plotlineId: true,
            title: true,
            label: true,
            sequenceNumber: true,
          },
        }),
      ).toEqual([
        {
          id: point.id,
          plotlineId: plotline.id,
          title: "The vault opens",
          label: "midpoint",
          sequenceNumber: 1,
        },
      ]);
    });

    it("retitles a work, sets its status, and publishes its manuscript", async () => {
      const work = await write<{ id: string; slug: string }>("create_work", {
        title: "Draft Title",
      });

      const updated = await write<Record<string, unknown>>("update_work", {
        workSlug: work.slug,
        title: "Final Title",
        status: "revision",
        publishManuscript: true,
      });

      expect(updated).toMatchObject({
        id: work.id,
        title: "Final Title",
        slug: "final-title",
        status: "revision",
        publishManuscript: true,
      });
      expect(
        await prisma.work.findUniqueOrThrow({
          where: { id: work.id },
          select: {
            title: true,
            slug: true,
            status: true,
            publishManuscript: true,
          },
        }),
      ).toEqual({
        title: "Final Title",
        slug: "final-title",
        status: "revision",
        publishManuscript: true,
      });
      await recordedOnce("Work", work.id, "UPDATE");
    });

    it("creates a work in a format, changes the format, and reads it back", async () => {
      const work = await write<{ id: string; slug: string; format: string }>(
        "create_work",
        { title: "Season One", format: "TV_SEASON" },
      );
      expect(work.format).toBe("TV_SEASON");

      const updated = await write<Record<string, unknown>>("update_work", {
        workSlug: work.slug,
        format: "CAMPAIGN",
      });

      expect(updated).toMatchObject({
        title: "Season One",
        format: "CAMPAIGN",
      });
      expect(
        await write<Record<string, unknown>>("get_work", {
          workSlug: work.slug,
        }),
      ).toMatchObject({ format: "CAMPAIGN" });
      await recordedOnce("Work", work.id, "UPDATE");
    });

    it("refuses a work format that doesn't exist", async () => {
      await refused("create_work", { title: "Radio Play", format: "RADIO" });
      expect(await prisma.work.count()).toBe(0);
    });

    it("deletes a work with its chapters and scenes, unlinks plot points, and undo restores everything", async () => {
      const { work, chapter, scene } = await workWithScene();
      const plotline = await write<{ slug: string }>("create_plotline", {
        name: "Arc",
      });
      const point = await write<{ id: string }>("create_plot_point", {
        plotlineSlug: plotline.slug,
        title: "Landfall",
        sceneId: scene.id,
      });

      const res = await rw.run("delete_work", { workSlug: work.slug });
      expect(res.text).toBe('Deleted work "the-first-book".');
      expect(await prisma.work.count()).toBe(0);
      expect(await prisma.chapter.count()).toBe(0);
      expect(await prisma.scene.count()).toBe(0);
      expect(
        await prisma.plotPoint.findUniqueOrThrow({
          where: { id: point.id },
          select: { sceneId: true },
        }),
      ).toEqual({ sceneId: null });

      await undo(await recordedOnce("Work", work.id, "DELETE"));

      expect(
        await prisma.scene.findMany({
          select: { id: true, chapterId: true, content: true },
        }),
      ).toEqual([
        {
          id: scene.id,
          chapterId: chapter.id,
          content: "Rain fell on the docks.",
        },
      ]);
      expect(
        await prisma.chapter.findMany({ select: { id: true, workId: true } }),
      ).toEqual([{ id: chapter.id, workId: work.id }]);
      expect(
        await prisma.plotPoint.findUniqueOrThrow({
          where: { id: point.id },
          select: { sceneId: true },
        }),
      ).toEqual({ sceneId: scene.id });
    });

    it("updates a chapter's title and position and clears its notes", async () => {
      const work = await write<{ slug: string }>("create_work", {
        title: "Book",
      });
      const chapter = await write<{ id: string }>("create_chapter", {
        workSlug: work.slug,
        title: "Untitled",
        notes: "Rewrite the opening.",
      });

      const updated = await write<Record<string, unknown>>("update_chapter", {
        chapterId: chapter.id,
        title: "Arrival",
        sequenceNumber: 4,
        notes: null,
      });

      expect(updated).toEqual({
        id: chapter.id,
        workId: expect.any(String),
        title: "Arrival",
        sequenceNumber: 4,
        _count: { scenes: 0 },
      });
      expect(
        await prisma.chapter.findUniqueOrThrow({
          where: { id: chapter.id },
          select: { title: true, sequenceNumber: true, notes: true },
        }),
      ).toEqual({ title: "Arrival", sequenceNumber: 4, notes: null });
      await recordedOnce("Chapter", chapter.id, "UPDATE");
    });

    it("refuses a chapter title over 200 characters or a position below 1, as the REST routes do", async () => {
      const work = await write<{ slug: string }>("create_work", {
        title: "Book",
      });
      const chapter = await write<{ id: string }>("create_chapter", {
        workSlug: work.slug,
        title: "Untitled",
      });
      const tooLong = "x".repeat(201);

      const errors = [
        await refused("create_chapter", {
          workSlug: work.slug,
          title: tooLong,
        }),
        await refused("create_chapter", {
          workSlug: work.slug,
          title: "Prologue",
          sequenceNumber: -1,
        }),
        await refused("update_chapter", {
          chapterId: chapter.id,
          title: tooLong,
        }),
        await refused("update_chapter", {
          chapterId: chapter.id,
          sequenceNumber: -1,
        }),
      ];

      expect(errors).toEqual([
        "title: Too big: expected string to have <=200 characters",
        "sequenceNumber: Too small: expected number to be >=1",
        "title: Too big: expected string to have <=200 characters",
        "sequenceNumber: Too small: expected number to be >=1",
      ]);
      expect(
        await prisma.chapter.findMany({
          select: { title: true, sequenceNumber: true },
        }),
      ).toEqual([{ title: "Untitled", sequenceNumber: 1 }]);
    });

    it("accepts a 200-character chapter title at position 1", async () => {
      const work = await write<{ slug: string }>("create_work", {
        title: "Book",
      });
      const title = "x".repeat(200);

      const created = await write<{ id: string }>("create_chapter", {
        workSlug: work.slug,
        title,
        sequenceNumber: 1,
      });
      await write("update_chapter", {
        chapterId: created.id,
        title,
        sequenceNumber: 1,
      });

      expect(
        await prisma.chapter.findMany({
          select: { title: true, sequenceNumber: true },
        }),
      ).toEqual([{ title, sequenceNumber: 1 }]);
    });

    it("deletes a chapter with its scenes and undo restores them", async () => {
      const { chapter, scene } = await workWithScene();

      const res = await rw.run("delete_chapter", { chapterId: chapter.id });
      expect(res.text).toBe(`Deleted chapter ${chapter.id}.`);
      expect(await prisma.chapter.count()).toBe(0);
      expect(await prisma.scene.count()).toBe(0);

      await undo(await recordedOnce("Chapter", chapter.id, "DELETE"));

      expect(
        await prisma.scene.findMany({
          select: { id: true, chapterId: true, title: true, content: true },
        }),
      ).toEqual([
        {
          id: scene.id,
          chapterId: chapter.id,
          title: "The Docks",
          content: "Rain fell on the docks.",
        },
      ]);
    });

    it("deletes a scene and undo restores its manuscript", async () => {
      const { chapter, scene } = await workWithScene();

      const res = await rw.run("delete_scene", { sceneId: scene.id });
      expect(res.text).toBe(`Deleted scene ${scene.id}.`);
      expect(await prisma.scene.count()).toBe(0);

      await undo(await recordedOnce("Scene", scene.id, "DELETE"));

      expect(
        await prisma.scene.findMany({
          select: { id: true, chapterId: true, content: true, wordCount: true },
        }),
      ).toEqual([
        {
          id: scene.id,
          chapterId: chapter.id,
          content: "Rain fell on the docks.",
          wordCount: 5,
        },
      ]);
    });

    it.each([
      [
        "update_plotline",
        { plotlineSlug: "missing", name: "X" },
        "Plotline not found",
      ],
      ["delete_plotline", { plotlineSlug: "missing" }, "Plotline not found"],
      ["delete_plot_point", { plotPointId: "missing" }, "Plot point not found"],
      ["update_work", { workSlug: "missing", title: "X" }, "Work not found"],
      ["delete_work", { workSlug: "missing" }, "Work not found"],
      [
        "update_chapter",
        { chapterId: "missing", title: "X" },
        "Chapter not found",
      ],
      ["delete_chapter", { chapterId: "missing" }, "Chapter not found"],
      ["delete_scene", { sceneId: "missing" }, "Scene not found"],
    ])(
      "%s reports an unknown record as not found",
      async (tool, args, message) => {
        expect(await refused(tool, args)).toBe(message);
      },
    );
  });

  describe("lore categories", () => {
    it("creates categories at the end of the lore index order", async () => {
      const first = await write<{ id: string }>("create_lore_category", {
        name: "  History ",
      });
      const second = await write<{ id: string }>("create_lore_category", {
        name: "Religion",
      });

      expect(first).toEqual({
        id: expect.any(String),
        name: "History",
        sortOrder: 0,
      });
      expect(second).toEqual({
        id: expect.any(String),
        name: "Religion",
        sortOrder: 1,
      });
      await recordedOnce("LoreCategory", first.id, "CREATE");
    });

    it("refuses a category name that differs from an existing one only in case", async () => {
      await write("create_lore_category", { name: "History" });

      expect(await refused("create_lore_category", { name: "history" })).toBe(
        'A lore category called "History" already exists.',
      );
      expect(await prisma.loreCategory.count()).toBe(1);
    });

    it("deletes a category, leaving its articles uncategorized, and undo files them again", async () => {
      const article = await write<{ id: string }>("create_lore_article", {
        title: "The Founding",
        content: "It began.",
        category: "History",
      });
      const { id: categoryId } = await prisma.loreCategory.findFirstOrThrow({
        select: { id: true },
      });

      const res = await rw.run("delete_lore_category", {
        category: "history",
      });
      expect(res.text).toBe('Deleted lore category "History".');
      expect(
        await prisma.loreArticle.findUniqueOrThrow({
          where: { id: article.id },
          select: { categoryId: true },
        }),
      ).toEqual({ categoryId: null });

      await undo(await recordedOnce("LoreCategory", categoryId, "DELETE"));

      expect(
        await prisma.loreArticle.findUniqueOrThrow({
          where: { id: article.id },
          select: { category: { select: { id: true, name: true } } },
        }),
      ).toEqual({ category: { id: categoryId, name: "History" } });
    });

    it("names the existing categories when asked to delete an unknown one", async () => {
      await write("create_lore_category", { name: "History" });

      expect(await refused("delete_lore_category", { category: "Magic" })).toBe(
        'No lore category is called "Magic". Existing categories: "History".',
      );
    });
  });

  describe("tags", () => {
    it("creates a tag with a color", async () => {
      const tag = await write<{ id: string }>("create_tag", {
        name: "rebel",
        color: "#ef4444",
      });

      expect(tag).toEqual({
        id: expect.any(String),
        name: "rebel",
        color: "#ef4444",
      });
      await recordedOnce("Tag", tag.id, "CREATE");
    });

    it("refuses to create a tag whose name is taken", async () => {
      await write("create_tag", { name: "rebel" });

      expect(await refused("create_tag", { name: "rebel" })).toBe(
        'A tag called "rebel" already exists.',
      );
      expect(await prisma.tag.count()).toBe(1);
    });

    it("renames a tag and the entities that have it keep it under the new name", async () => {
      await write("create_entity", {
        type: "CHARACTER",
        name: "Ilsa",
        tags: ["rebel"],
      });
      const tag = await prisma.tag.findFirstOrThrow({ select: { id: true } });

      const renamed = await write("update_tag", {
        tag: "rebel",
        name: "rebellion",
        color: "#ef4444",
      });

      expect(renamed).toEqual({
        id: tag.id,
        name: "rebellion",
        color: "#ef4444",
      });
      const ilsa = await write<{ tags: string[] }>("get_entity", {
        entitySlug: "ilsa",
      });
      expect(ilsa.tags).toEqual(["rebellion"]);
      await recordedOnce("Tag", tag.id, "UPDATE");
    });

    it("refuses to rename a tag to a name another tag has", async () => {
      await write("create_tag", { name: "rebel" });
      await write("create_tag", { name: "empire" });

      expect(
        await refused("update_tag", { tag: "rebel", name: "empire" }),
      ).toBe('A tag called "empire" already exists.');
    });

    it("deletes a tag from every entity and lore article, and undo puts it back on them", async () => {
      await write("create_entity", {
        type: "CHARACTER",
        name: "Ilsa",
        tags: ["rebel"],
      });
      await write("create_lore_article", {
        title: "The Uprising",
        content: "It spread.",
        tags: ["rebel"],
      });
      const tag = await prisma.tag.findFirstOrThrow({ select: { id: true } });

      const res = await rw.run("delete_tag", { tag: "rebel" });
      expect(res.text).toBe('Deleted tag "rebel".');
      expect(await prisma.entityTag.count()).toBe(0);
      expect(await prisma.loreArticleTag.count()).toBe(0);
      expect(await prisma.entity.count()).toBe(1);
      expect(await prisma.loreArticle.count()).toBe(1);

      await undo(await recordedOnce("Tag", tag.id, "DELETE"));

      expect(
        await prisma.entityTag.findMany({
          select: { tagId: true, entity: { select: { slug: true } } },
        }),
      ).toEqual([{ tagId: tag.id, entity: { slug: "ilsa" } }]);
      expect(
        await prisma.loreArticleTag.findMany({
          select: { tagId: true, loreArticle: { select: { slug: true } } },
        }),
      ).toEqual([{ tagId: tag.id, loreArticle: { slug: "the-uprising" } }]);
    });

    it("reports an unknown tag as not found", async () => {
      expect(await refused("delete_tag", { tag: "missing" })).toBe(
        "Tag not found",
      );
      expect(await refused("update_tag", { tag: "missing", name: "x" })).toBe(
        "Tag not found",
      );
    });
  });

  describe("organization membership", () => {
    async function orgAndCharacter() {
      const org = await write<{ id: string }>("create_entity", {
        type: "ORGANIZATION",
        name: "The Circle",
      });
      await write("create_entity", { type: "CHARACTER", name: "Ilsa Vane" });
      return org;
    }

    it("adds a character to an organization as a membership labelled with the role", async () => {
      await orgAndCharacter();

      const result = await write<{ id: string }>("add_org_member", {
        organizationSlug: "the-circle",
        characterSlug: "ilsa-vane",
        role: "founder",
      });

      expect(
        await prisma.relationship.findMany({
          select: {
            kind: true,
            label: true,
            targetLabel: true,
            sourceEntity: { select: { slug: true } },
            targetEntity: { select: { slug: true } },
          },
        }),
      ).toEqual([
        {
          kind: "membership",
          label: "founder",
          targetLabel: "Has member",
          sourceEntity: { slug: "ilsa-vane" },
          targetEntity: { slug: "the-circle" },
        },
      ]);
      await recordedOnce("Relationship", result.id, "CREATE");
    });

    it("removes a member and undo restores the membership with its role", async () => {
      await orgAndCharacter();
      const added = await write<{ id: string }>("add_org_member", {
        organizationSlug: "the-circle",
        characterSlug: "ilsa-vane",
        role: "spy",
      });

      const result = await write("remove_org_member", {
        organizationSlug: "the-circle",
        characterSlug: "ilsa-vane",
      });

      expect(result).toBe(
        'Deleted the membership of "ilsa-vane" in "the-circle".',
      );
      expect(await prisma.entity.count()).toBe(2);
      expect(await prisma.relationship.count()).toBe(0);
      const removal = await recordedOnce("Relationship", added.id, "DELETE");

      await undo(removal);

      expect(
        await prisma.relationship.findMany({
          select: { id: true, kind: true, label: true },
        }),
      ).toEqual([{ id: added.id, kind: "membership", label: "spy" }]);
    });

    it("reports removing a character who is not a member", async () => {
      await orgAndCharacter();

      expect(
        await refused("remove_org_member", {
          organizationSlug: "the-circle",
          characterSlug: "ilsa-vane",
        }),
      ).toBe("Ilsa Vane is not a member of The Circle.");
    });

    it("refuses an organization slug that names a character", async () => {
      await orgAndCharacter();

      expect(
        await refused("add_org_member", {
          organizationSlug: "ilsa-vane",
          characterSlug: "ilsa-vane",
        }),
      ).toBe("A membership runs from a character to an organization.");
    });
  });

  describe("world credit", () => {
    function storedCredit() {
      return prisma.project.findUniqueOrThrow({
        where: { id: projectId },
        select: { creditKind: true, creditName: true, creditUrl: true },
      });
    }

    it("sets a custom credit with a trimmed name and link", async () => {
      const credit = await write("update_world_credit", {
        kind: "CUSTOM",
        name: "  Gray Owl Studio ",
        url: " https://grayowl.example ",
      });

      expect(credit).toEqual({
        kind: "CUSTOM",
        name: "Gray Owl Studio",
        url: "https://grayowl.example",
      });
      expect(await storedCredit()).toEqual({
        creditKind: "CUSTOM",
        creditName: "Gray Owl Studio",
        creditUrl: "https://grayowl.example",
      });
      await recordedOnce("Project", projectId, "UPDATE");
    });

    it("clears the custom name and link when switching to the profile credit", async () => {
      await write("update_world_credit", {
        kind: "CUSTOM",
        name: "Gray Owl Studio",
        url: "https://grayowl.example",
      });

      const credit = await write("update_world_credit", {
        kind: "PROFILE",
        name: "Ignored",
      });

      expect(credit).toEqual({ kind: "PROFILE" });
      expect(await storedCredit()).toEqual({
        creditKind: "PROFILE",
        creditName: null,
        creditUrl: null,
      });
    });

    it("refuses a custom credit without a name and leaves the credit unchanged", async () => {
      const message = await refused("update_world_credit", {
        kind: "CUSTOM",
        name: "   ",
      });

      expect(message).toContain("A custom credit needs a name");
      expect(await storedCredit()).toEqual({
        creditKind: "NONE",
        creditName: null,
        creditUrl: null,
      });
    });

    it("refuses a custom credit link that is not http or https", async () => {
      const message = await refused("update_world_credit", {
        kind: "CUSTOM",
        name: "Gray Owl Studio",
        url: "javascript:alert(1)",
      });

      expect(message).toContain("The credit link must be an http or https URL");
      expect(await storedCredit()).toEqual({
        creditKind: "NONE",
        creditName: null,
        creditUrl: null,
      });
    });
  });
});
