import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { FORMER_WRITE_TOOLS, TestMcpClient } from "../test/mcp-client";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { ApiKeysService } from "../api-keys/api-keys.service";

/**
 * The write tools (one per kind of record, each taking lists of changes), the
 * delete tool, and the history tools that undo what they write.
 */
describe("MCP write, delete, and history tools (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let projectId: string;
  let keyId: string;
  let rw: TestMcpClient;
  let ro: TestMcpClient;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const { user } = await createAuthenticatedUser(prisma, module, {
      email: "mcp-write@example.com",
    });
    const project = await module
      .get(ProjectsService)
      .create(user.id, { name: "Write World" });
    projectId = project.id;
    const keys = module.get(ApiKeysService);
    const key = await keys.create(project.id, user.id, {
      name: "rw",
      permissions: "READ_WRITE",
    });
    keyId = key.id;
    rw = new TestMcpClient(app, `/v1/mcp/${project.slug}`, key.key);
    const readOnly = await keys.create(project.id, user.id, {
      name: "ro",
      permissions: "READ_ONLY",
    });
    ro = new TestMcpClient(app, `/v1/mcp/${project.slug}`, readOnly.key);
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  async function write<T>(name: string, args: object): Promise<T> {
    const res = await rw.call<T>(name, args);
    expect(res.ok, res.text).toBe(true);
    return res.data;
  }

  async function refused(name: string, args: object) {
    const res = await rw.call<{ error: string; failed?: unknown }>(name, args);
    expect(res.ok).toBe(false);
    return res.data;
  }

  type Change<R = Record<string, unknown>> = {
    historyEntryId: string;
    results: R;
  };

  async function historyEntries() {
    return prisma.ledgerEntry.findMany({
      where: { projectId },
      orderBy: { sequence: "asc" },
      select: {
        id: true,
        operation: true,
        targetModel: true,
        operationId: true,
        batch: true,
        actorType: true,
        actorId: true,
      },
    });
  }

  async function entities() {
    return prisma.entity.findMany({
      where: { projectId },
      orderBy: { name: "asc" },
      select: { name: true, slug: true, summary: true },
    });
  }

  describe("tool list", () => {
    type ListedTool = Awaited<ReturnType<TestMcpClient["listToolsFull"]>>[0];
    let tools: ListedTool[];
    const byName = (name: string) => tools.find((t) => t.name === name)!;

    beforeEach(async () => {
      tools = await rw.listToolsFull();
    });

    it("offers one write tool per kind of record, a delete tool, and no per-action write tools", () => {
      const writes = tools
        .filter((t) => t.annotations?.readOnlyHint === false)
        .map((t) => t.name);
      expect(writes).toEqual([
        "upload_image",
        "undo_change",
        "entities",
        "relationships",
        "timeline",
        "lore",
        "story",
        "tags",
        "entity_types",
        "gallery",
        "world",
        "delete",
      ]);
    });

    it("marks only delete and undo_change as destructive, and says false on every other tool", () => {
      expect(
        tools
          .filter((t) => t.annotations?.destructiveHint === true)
          .map((t) => t.name),
      ).toEqual(["undo_change", "delete"]);
      // MCP clients assume a tool is destructive when the hint is missing.
      expect(
        tools
          .filter((t) => t.annotations?.destructiveHint === undefined)
          .map((t) => t.name),
      ).toEqual([]);
    });

    it("keeps every former write tool's change available as a list of a write tool or a kind of delete", () => {
      const deleteKinds = (
        byName("delete").inputSchema as {
          properties: {
            items: { items: { properties: { kind: { enum: string[] } } } };
          };
        }
      ).properties.items.items.properties.kind.enum;
      const missing = Object.entries(FORMER_WRITE_TOOLS).filter(([, place]) =>
        "kind" in place
          ? !deleteKinds.includes(place.kind)
          : !(place.list in (byName(place.tool).inputSchema?.properties ?? {})),
      );
      expect(missing).toEqual([]);
      expect(Object.keys(FORMER_WRITE_TOOLS).sort()).toEqual(
        [
          "add_gallery_image",
          "add_org_member",
          "create_chapter",
          "create_entity",
          "create_entity_type",
          "create_era",
          "create_lore_article",
          "create_lore_category",
          "create_plot_point",
          "create_plotline",
          "create_relationship",
          "create_scene",
          "create_tag",
          "create_timeline_event",
          "create_work",
          "delete_chapter",
          "delete_entity",
          "delete_entity_type",
          "delete_era",
          "delete_lore_article",
          "delete_lore_category",
          "delete_plot_point",
          "delete_plotline",
          "delete_relationship",
          "delete_scene",
          "delete_tag",
          "delete_timeline_event",
          "delete_work",
          "remove_gallery_image",
          "remove_org_member",
          "reorder_chapters",
          "reorder_gallery",
          "reorder_lore_categories",
          "reorder_plot_points",
          "reorder_scenes",
          "shift_era",
          "update_built_in_type_color",
          "update_chapter",
          "update_entity",
          "update_entity_field_schema",
          "update_entity_type",
          "update_era",
          "update_gallery_image",
          "update_lore_article",
          "update_lore_category",
          "update_plot_point",
          "update_plotline",
          "update_project",
          "update_relationship",
          "update_scene",
          "update_style_guide",
          "update_tag",
          "update_timeline_config",
          "update_timeline_event",
          "update_work",
          "update_world_credit",
          "write_scene_manuscript",
        ].sort(),
      );
    });

    it("gives every tool a plain object schema without a top-level union, and describes every list", () => {
      const unions = tools
        .filter((t) => {
          const schema = t.inputSchema as Record<string, unknown>;
          return (
            schema.type !== "object" || "oneOf" in schema || "anyOf" in schema
          );
        })
        .map((t) => t.name);
      expect(unions).toEqual([]);

      const undescribed = ["entities", "timeline", "story", "world"].flatMap(
        (name) =>
          Object.entries(byName(name).inputSchema?.properties ?? {})
            .filter(([, property]) => !property.description)
            .map(([list]) => `${name}.${list}`),
      );
      expect(undescribed).toEqual([]);
      expect(byName("entities").inputSchema).toMatchObject({
        type: "object",
        properties: {
          create: { type: "array", minItems: 1, maxItems: 100 },
          update: { type: "array", minItems: 1, maxItems: 100 },
          add_members: { type: "array", minItems: 1, maxItems: 100 },
        },
      });
      expect(
        (byName("entities").inputSchema as { required?: string[] }).required,
      ).toBeUndefined();
    });

    it("offers no write tool to read-only connections", async () => {
      const writes = tools
        .filter((t) => t.annotations?.readOnlyHint === false)
        .map((t) => t.name);
      const readOnly = await ro.listTools();
      expect(readOnly.filter((name) => writes.includes(name))).toEqual([]);
    });
  });

  describe("write tools", () => {
    it("creates and updates in one call, saved as one history operation the creates open", async () => {
      await rw.run("create_entity", { type: "CHARACTER", name: "Tavi" });
      const before = (await historyEntries()).map((e) => e.id);

      const out = await write<
        Change<{ create: { name: string }[]; update: { summary: string }[] }>
      >("entities", {
        update: [{ entitySlug: "tavi", summary: "A smuggler" }],
        create: [
          { type: "CHARACTER", name: "Ilsa" },
          { type: "ORGANIZATION", name: "Tidewardens" },
        ],
      });

      expect(Object.keys(out.results)).toEqual(["create", "update"]);
      expect(out.results.create.map((r) => r.name)).toEqual([
        "Ilsa",
        "Tidewardens",
      ]);
      expect(out.results.update.map((r) => r.summary)).toEqual(["A smuggler"]);
      const actor = { actorType: "api_key", actorId: keyId };
      expect(
        (await historyEntries()).filter((e) => !before.includes(e.id)),
      ).toEqual([
        {
          id: out.historyEntryId,
          operation: "CREATE",
          targetModel: "Entity",
          operationId: out.historyEntryId,
          batch: true,
          ...actor,
        },
        {
          id: expect.any(String),
          operation: "CREATE",
          targetModel: "Entity",
          operationId: out.historyEntryId,
          batch: false,
          ...actor,
        },
        {
          id: expect.any(String),
          operation: "UPDATE",
          targetModel: "Entity",
          operationId: out.historyEntryId,
          batch: false,
          ...actor,
        },
      ]);
    });

    it("undoes a mixed create and update call in one step", async () => {
      await rw.run("create_entity", { type: "CHARACTER", name: "Tavi" });
      const out = await write<Change>("entities", {
        create: [{ type: "CHARACTER", name: "Ilsa" }],
        update: [{ entitySlug: "tavi", summary: "A smuggler" }],
      });

      await write("undo_change", { entryId: out.historyEntryId });

      expect(await entities()).toEqual([
        { name: "Tavi", slug: "tavi", summary: null },
      ]);
    });

    it("saves nothing when one item fails, and names its list and index", async () => {
      await rw.run("create_entity", { type: "CHARACTER", name: "Tavi" });
      const before = await historyEntries();

      const error = await refused("entities", {
        create: [{ type: "CHARACTER", name: "Ilsa" }],
        update: [
          { entitySlug: "tavi", summary: "A smuggler" },
          { entitySlug: "nobody", summary: "Unknown" },
        ],
      });

      expect(error).toEqual({
        error: "update[1] failed, so nothing was saved: Entity not found",
        failed: { list: "update", index: 1 },
      });
      expect(await entities()).toEqual([
        { name: "Tavi", slug: "tavi", summary: null },
      ]);
      expect(await historyEntries()).toEqual(before);
    });

    it("creates an era and places new events in it in one call", async () => {
      const out = await write<
        Change<{
          create_eras: { slug: string }[];
          create_events: { name: string }[];
        }>
      >("timeline", {
        create_events: [
          { name: "Founding", date: "2041-03-31", eraSlug: "reconstruction" },
        ],
        create_eras: [
          { name: "Reconstruction", startDate: 2040, endDate: 2045 },
        ],
      });

      expect(out.results.create_eras.map((e) => e.slug)).toEqual([
        "reconstruction",
      ]);
      expect(
        await prisma.timelineEvent.findMany({
          where: { projectId },
          select: { name: true, era: { select: { slug: true } } },
        }),
      ).toEqual([{ name: "Founding", era: { slug: "reconstruction" } }]);
    });

    it("takes a single object for world settings and returns its result under the same key", async () => {
      const out = await write<
        Change<{ style_guide: { tone: string }; project: { name: string } }>
      >("world", {
        project: { description: "A drowned coast" },
        style_guide: { tone: "Salt-worn" },
      });

      expect(out.results).toMatchObject({
        project: { name: "Write World", description: "A drowned coast" },
        style_guide: { tone: "Salt-worn" },
      });
    });

    it("refuses a call with no lists", async () => {
      expect(await refused("tags", {})).toEqual({
        error: "Send at least one of: create, update.",
      });
    });

    it("groups renames and the link rewrites they cause under the call's one history operation", async () => {
      await rw.run("create_entity", { type: "CHARACTER", name: "Ilsa Vane" });
      await rw.run("create_entity", { type: "CHARACTER", name: "Oren Tal" });
      await rw.run("create_lore_article", {
        title: "The Crossing",
        content: "[[Ilsa Vane]] flew [[Oren Tal]] across the strait.",
      });
      const before = (await historyEntries()).map((e) => e.id);

      const out = await write<Change>("entities", {
        update: [
          { entitySlug: "ilsa-vane", name: "Ilsa Marrow" },
          { entitySlug: "oren-tal", name: "Oren Hale" },
        ],
      });

      const article = () =>
        prisma.loreArticle.findFirstOrThrow({
          where: { projectId },
          select: { content: true },
        });
      expect(await article()).toEqual({
        content: "[[Ilsa Marrow]] flew [[Oren Hale]] across the strait.",
      });
      const added = (await historyEntries()).filter(
        (e) => !before.includes(e.id),
      );
      expect(added.map((e) => [e.targetModel, e.operationId]).sort()).toEqual([
        ["Entity", out.historyEntryId],
        ["Entity", out.historyEntryId],
        ["LoreArticle", out.historyEntryId],
        ["LoreArticle", out.historyEntryId],
      ]);

      await write("undo_change", { entryId: out.historyEntryId });

      expect(await article()).toEqual({
        content: "[[Ilsa Vane]] flew [[Oren Tal]] across the strait.",
      });
    });

    it("accepts 100 items in a list and rejects 101 or none", async () => {
      const tag = (i: number) => ({ name: `tag-${i}` });
      const hundred = await write<Change<{ create: unknown[] }>>("tags", {
        create: Array.from({ length: 100 }, (_, i) => tag(i)),
      });
      expect(hundred.results.create).toHaveLength(100);

      for (const create of [
        Array.from({ length: 101 }, (_, i) => tag(i + 100)),
        [],
      ]) {
        const res = await rw.call("tags", { create });
        expect(res.ok).toBe(false);
      }
      expect(await prisma.tag.count({ where: { projectId } })).toBe(100);
    });
  });

  describe("delete", () => {
    async function seed() {
      for (const name of ["Ilsa", "Oren"]) {
        await rw.run("create_entity", { type: "CHARACTER", name });
      }
      const relationship = await rw.run<{ id: string }>("create_relationship", {
        sourceEntitySlug: "ilsa",
        targetEntitySlug: "oren",
        label: "Rival of",
      });
      await rw.run("create_tag", { name: "unresolved" });
      return { relationshipId: relationship.data.id };
    }

    it("deletes records of several kinds in one call and restores them all in one undo", async () => {
      const { relationshipId } = await seed();

      const out = await write<Change<unknown[]>>("delete", {
        items: [
          { kind: "relationship", id: relationshipId },
          { kind: "tag", name: "unresolved" },
          { kind: "entity", slug: "oren" },
        ],
      });

      expect(out).toEqual({
        historyEntryId: expect.any(String),
        results: [
          `Deleted relationship ${relationshipId}.`,
          'Deleted tag "unresolved".',
          'Deleted entity "oren".',
        ],
      });
      expect(await entities()).toEqual([
        { name: "Ilsa", slug: "ilsa", summary: null },
      ]);
      expect(await prisma.tag.count({ where: { projectId } })).toBe(0);

      await write("undo_change", { entryId: out.historyEntryId });

      expect((await entities()).map((e) => e.slug)).toEqual(["ilsa", "oren"]);
      expect(await prisma.relationship.count({ where: { projectId } })).toBe(1);
      expect(await prisma.tag.count({ where: { projectId } })).toBe(1);
    });

    it("deletes nothing when one item fails, and names the item", async () => {
      const { relationshipId } = await seed();
      const before = await historyEntries();

      const error = await refused("delete", {
        items: [
          { kind: "relationship", id: relationshipId },
          { kind: "entity", slug: "ilsa" },
          { kind: "era", slug: "no-such-era" },
        ],
      });

      expect(error).toEqual({
        error: "items[2] failed, so nothing was saved: Era not found",
        failed: { list: "items", index: 2 },
      });
      expect((await entities()).map((e) => e.slug)).toEqual(["ilsa", "oren"]);
      expect(await prisma.relationship.count({ where: { projectId } })).toBe(1);
      expect(await historyEntries()).toEqual(before);
    });

    it("refuses an item that addresses its record with the wrong field, before deleting anything", async () => {
      await seed();

      const error = await refused("delete", {
        items: [
          { kind: "tag", name: "unresolved" },
          { kind: "entity", id: "ilsa" },
        ],
      });

      expect(error).toEqual({
        error:
          "items[1] failed, so nothing was saved: entity items take slug; missing slug; entity items don't take id",
        failed: { list: "items", index: 1 },
      });
      expect(await prisma.tag.count({ where: { projectId } })).toBe(1);
    });

    it("takes a character out of an organization and keeps both entities", async () => {
      await rw.run("create_entity", { type: "CHARACTER", name: "Ilsa" });
      await rw.run("create_entity", { type: "ORGANIZATION", name: "Guild" });
      await rw.run("add_org_member", {
        organizationSlug: "guild",
        characterSlug: "ilsa",
        role: "Captain",
      });

      const out = await write<Change<unknown[]>>("delete", {
        items: [{ kind: "org_member", slug: "guild", characterSlug: "ilsa" }],
      });

      expect(out.results).toEqual([
        { organization: { slug: "guild", name: "Guild" }, members: [] },
      ]);
      expect((await entities()).map((e) => e.slug)).toEqual(["guild", "ilsa"]);
    });
  });

  describe("undo_change", () => {
    it("refuses to undo a call when one of its records changed afterwards", async () => {
      const out = await write<Change>("entities", {
        create: [
          { type: "CHARACTER", name: "Ilsa" },
          { type: "CHARACTER", name: "Oren" },
        ],
      });
      await rw.run("update_entity", { entitySlug: "oren", summary: "Later" });

      expect(
        await refused("undo_change", { entryId: out.historyEntryId }),
      ).toEqual({
        error:
          'This batch can\'t be undone: "Oren" changed after the batch. Undo that change first.',
      });
      expect(await prisma.entity.count({ where: { projectId } })).toBe(2);
    });

    it("uses the same conflict messages as the web app's undo", async () => {
      await rw.run("create_entity", { type: "CHARACTER", name: "Ilsa" });
      await rw.run("update_entity", { entitySlug: "ilsa", summary: "First" });
      const second = await write<Change>("entities", {
        update: [{ entitySlug: "ilsa", summary: "Second" }],
      });
      const [first] = await prisma.ledgerEntry.findMany({
        where: { projectId, operation: "UPDATE" },
        orderBy: { sequence: "asc" },
        select: { id: true },
      });

      expect(await refused("undo_change", { entryId: first!.id })).toEqual({
        error:
          "This item was changed after this entry; undo the later change first.",
      });
      await write("undo_change", { entryId: second.historyEntryId });
      expect(
        await refused("undo_change", { entryId: second.historyEntryId }),
      ).toEqual({ error: "This change has already been undone." });
      expect(await refused("undo_change", { entryId: "missing" })).toEqual({
        error: "Ledger entry not found",
      });
    });
  });

  describe("list_history", () => {
    it("lists who changed what, newest first, filtered to one record and paged", async () => {
      const created = await write<Change<{ create: { id: string }[] }>>(
        "entities",
        { create: [{ type: "CHARACTER", name: "Ilsa" }] },
      );
      const ilsa = created.results.create[0]!;
      await rw.run("create_entity", { type: "CHARACTER", name: "Oren" });
      await rw.run("update_entity", { entitySlug: "ilsa", summary: "A pilot" });

      const page = await write<{ entries: unknown[]; total: number }>(
        "list_history",
        { targetModel: "Entity", targetId: ilsa.id, limit: 1 },
      );

      expect(page).toEqual({
        total: 2,
        entries: [
          {
            id: expect.any(String),
            at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
            operation: "UPDATE",
            summary: "Added Summary",
            record: { kind: "character", name: "Ilsa" },
            targetModel: "Entity",
            targetId: ilsa.id,
            changes: [
              expect.objectContaining({ field: "summary", label: "Summary" }),
            ],
            actor: { type: "api_key", label: "rw" },
            operationId: expect.any(String),
            batch: true,
            reversible: true,
          },
        ],
      });
      const next = await write<{ entries: { operation: string }[] }>(
        "list_history",
        { targetModel: "Entity", targetId: ilsa.id, limit: 1, offset: 1 },
      );
      expect(next.entries.map((e) => e.operation)).toEqual(["CREATE"]);
    });
  });
});
