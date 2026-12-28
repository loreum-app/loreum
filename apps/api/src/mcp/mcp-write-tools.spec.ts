import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
  onTestFinished,
} from "vitest";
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
        "maps",
        "knowledge",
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
          create: { type: "array", maxItems: 100 },
          update: { type: "array", maxItems: 100 },
          add_members: { type: "array", maxItems: 100 },
        },
      });
      expect(
        (byName("entities").inputSchema as { required?: string[] }).required,
      ).toBeUndefined();
    });

    it("refuses unknown keys in every write tool's schema, its items, and delete items", () => {
      const writes = tools.filter(
        (t) =>
          t.annotations?.readOnlyHint === false &&
          !["upload_image", "undo_change"].includes(t.name),
      );
      const open = writes.flatMap((t) => {
        const schema = t.inputSchema as {
          additionalProperties?: boolean;
          properties: Record<
            string,
            {
              additionalProperties?: boolean;
              items?: { additionalProperties?: boolean };
            }
          >;
        };
        return [
          ...(schema.additionalProperties === false ? [] : [t.name]),
          ...Object.entries(schema.properties)
            .filter(
              ([, list]) => (list.items ?? list).additionalProperties !== false,
            )
            .map(([list]) => `${t.name}.${list}`),
        ];
      });
      expect(open).toEqual([]);
    });

    it("tells clients to take slugs from results rather than guess them", () => {
      const writes = tools.filter(
        (t) =>
          t.annotations?.readOnlyHint === false &&
          !["upload_image", "undo_change"].includes(t.name),
      );
      expect(
        writes.filter((t) =>
          /lowercase with hyphens/.test(t.description ?? ""),
        ),
      ).toEqual([]);
      expect(
        writes
          .filter((t) => !(t.description ?? "").includes("don't guess them"))
          .map((t) => t.name),
      ).toEqual([]);
    });

    it("tells clients what deleting a timeline event does to periods, statuses, and region shapes", () => {
      const description = byName("delete").description ?? "";
      expect(description).toContain(
        "other names, statuses, and relationships whose period starts or ends at it, and shapes of map regions that start at it, keep its date and are marked needsEvent until they get a new event, and undoing the delete links them to it again",
      );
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

    describe("an update of a text that someone else changed meanwhile", () => {
      const CHANGED = /changed (this )?since you opened it/;

      it("saves nothing when the update says which text it began from", async () => {
        const { results } = await write<Change<{ create: { slug: string }[] }>>(
          "entities",
          { create: [{ type: "CHARACTER", name: "Ilse", backstory: "Hers." }] },
        );
        const entitySlug = results.create[0]!.slug;
        await write("lore", {
          create_articles: [{ title: "Tides", content: "Hers." }],
        });
        await write("story", {
          create_plotlines: [{ name: "The Bell", description: "Hers." }],
          create_works: [{ title: "Low Water", synopsis: "Hers." }],
        });
        const update = (shown: string, text: string) => [
          [
            "entities",
            {
              update: [
                {
                  entitySlug,
                  backstory: text,
                  shownTexts: { backstory: shown },
                },
              ],
            },
          ] as const,
          [
            "lore",
            {
              update_articles: [
                {
                  articleSlug: "tides",
                  content: text,
                  shownTexts: { content: shown },
                },
              ],
            },
          ] as const,
          [
            "story",
            {
              update_plotlines: [
                {
                  plotlineSlug: "the-bell",
                  description: text,
                  shownTexts: { description: shown },
                },
              ],
            },
          ] as const,
          [
            "story",
            {
              update_works: [
                {
                  workSlug: "low-water",
                  synopsis: text,
                  shownTexts: { synopsis: shown },
                },
              ],
            },
          ] as const,
        ];

        for (const [tool, args] of update("An older text.", "Mine.")) {
          expect((await refused(tool, args)).error).toMatch(CHANGED);
        }
        for (const [tool, args] of update("Hers.", "Mine.")) {
          await write(tool, args);
        }

        expect(
          await prisma.loreArticle.findFirst({ select: { content: true } }),
        ).toEqual({ content: "Mine." });
      });

      it("saves nothing when the prose has another contentHash than the one it was read with", async () => {
        await write("story", { create_works: [{ title: "Low Water" }] });
        const chapter = await write<
          Change<{ create_chapters: { id: string }[] }>
        >("story", {
          create_chapters: [{ workSlug: "low-water", title: "Ebb" }],
        });
        const scene = await write<Change<{ create_scenes: { id: string }[] }>>(
          "story",
          {
            create_scenes: [
              { chapterId: chapter.results.create_chapters[0]!.id },
            ],
          },
        );
        const sceneId = scene.results.create_scenes[0]!.id;
        const read = () =>
          write<{ contentHash: string; text: string }>("get_scene_manuscript", {
            sceneId,
          });
        const { contentHash: baseContentHash } = await read();
        const mine = {
          write_manuscripts: [{ sceneId, content: "Mine.", baseContentHash }],
        };
        await write("story", {
          write_manuscripts: [{ sceneId, content: "Hers." }],
        });

        expect((await refused("story", mine)).error).toMatch(CHANGED);

        expect((await read()).text).toBe("Hers.");
      });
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

    it("marks entities, relationships, eras, events, and lore articles secret, and clears the mark", async () => {
      // Records can be marked secret only while collaboration is on; the
      // flag is read per request, so the tool list above stays as it is.
      process.env.COLLABORATION_ENABLED = "true";
      onTestFinished(() => {
        delete process.env.COLLABORATION_ENABLED;
      });
      const select = { secret: true } as const;
      const stored = async () => ({
        entities: await prisma.entity.findMany({
          where: { projectId },
          orderBy: { name: "asc" },
          select: { name: true, secret: true },
        }),
        relationship: await prisma.relationship.findFirstOrThrow({
          where: { projectId },
          select,
        }),
        era: await prisma.era.findFirstOrThrow({
          where: { projectId },
          select,
        }),
        event: await prisma.timelineEvent.findFirstOrThrow({
          where: { projectId },
          select,
        }),
        article: await prisma.loreArticle.findFirstOrThrow({
          where: { projectId },
          select,
        }),
      });

      await write("entities", {
        create: [
          { type: "CHARACTER", name: "Ilsa", secret: true },
          { type: "CHARACTER", name: "Tavi" },
        ],
      });
      const rel = await write<Change<{ create: { id: string }[] }>>(
        "relationships",
        {
          create: [
            {
              sourceEntitySlug: "ilsa",
              targetEntitySlug: "tavi",
              label: "Sister of",
              targetLabel: "Brother of",
              secret: true,
            },
          ],
        },
      );
      const timeline = await write<Change<{ create_events: { id: string }[] }>>(
        "timeline",
        {
          create_eras: [
            {
              name: "Hidden Age",
              startDate: 2040,
              endDate: 2045,
              secret: true,
            },
          ],
          create_events: [{ name: "Pact", date: "2041-03-31", secret: true }],
        },
      );
      await write("lore", {
        create_articles: [
          { title: "The Pact", content: "Signed at night.", secret: true },
        ],
      });

      expect(await stored()).toEqual({
        entities: [
          { name: "Ilsa", secret: true },
          { name: "Tavi", secret: false },
        ],
        relationship: { secret: true },
        era: { secret: true },
        event: { secret: true },
        article: { secret: true },
      });

      await write("entities", {
        update: [{ entitySlug: "ilsa", secret: false }],
      });
      await write("relationships", {
        update: [{ relationshipId: rel.results.create[0]!.id, secret: false }],
      });
      await write("timeline", {
        update_eras: [{ eraSlug: "hidden-age", secret: false }],
        update_events: [
          { eventId: timeline.results.create_events[0]!.id, secret: false },
        ],
      });
      await write("lore", {
        update_articles: [{ articleSlug: "the-pact", secret: false }],
      });

      expect(await stored()).toEqual({
        entities: [
          { name: "Ilsa", secret: false },
          { name: "Tavi", secret: false },
        ],
        relationship: { secret: false },
        era: { secret: false },
        event: { secret: false },
        article: { secret: false },
      });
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
        error:
          "tags failed, so nothing was saved: send at least one of: create, update",
      });
    });

    it("refuses a misspelled list before writing anything, naming the known lists", async () => {
      const error = await refused("timeline", {
        create_events: [{ name: "Founding", date: "2041-03-31" }],
        update_event: [{ eventId: "x", name: "Renamed" }],
      });

      expect(error).toEqual({
        error:
          'timeline failed, so nothing was saved: unknown list "update_event"; known: create_eras, update_eras, shift_eras, create_events, update_events',
      });
      expect(await prisma.timelineEvent.count({ where: { projectId } })).toBe(
        0,
      );
    });

    it("refuses an unknown field in an item and names the item", async () => {
      const error = await refused("entities", {
        create: [
          { type: "CHARACTER", name: "Ilsa" },
          { type: "CHARACTER", name: "Oren", sumary: "A typo" },
        ],
      });

      expect(error).toEqual({
        error:
          'create[1] failed, so nothing was saved: Unrecognized key: "sumary"',
        failed: { list: "create", index: 1 },
      });
      expect(await entities()).toEqual([]);
    });

    it("reports an invalid item in the same shape as a failed write", async () => {
      const error = await refused("entities", {
        create: [{ type: "CHARACTER", name: "Ilsa" }, { type: "DRAGON" }],
      });

      expect(error).toEqual({
        error:
          'create[1] failed, so nothing was saved: type: Invalid option: expected one of "CHARACTER"|"LOCATION"|"ORGANIZATION"|"ITEM"; name: Invalid input: expected string, received undefined',
        failed: { list: "create", index: 1 },
      });
      expect(await entities()).toEqual([]);
    });

    it("names a single world setting when it is invalid, and saves nothing", async () => {
      const error = await refused("world", {
        style_guide: { tone: "Salt-worn" },
        project: { visibility: "SECRET" },
      });

      expect(error).toEqual({
        error:
          'project failed, so nothing was saved: visibility: Invalid option: expected one of "PRIVATE"|"PUBLIC"|"UNLISTED"',
        failed: { list: "project" },
      });
      expect(await prisma.styleGuide.count({ where: { projectId } })).toBe(0);
    });

    it("changes the world's theme without adding to its history", async () => {
      const out = await write<Change>("world", {
        project: { theme: "fantasy" },
      });

      expect(out).not.toHaveProperty("historyEntryId");
      expect(
        (
          await prisma.project.findUniqueOrThrow({
            where: { id: projectId },
            select: { theme: true },
          })
        ).theme,
      ).toBe("fantasy");
      expect(await prisma.ledgerEntry.count({ where: { projectId } })).toBe(0);
    });

    it("refuses an unknown theme and saves nothing", async () => {
      const error = await refused("world", {
        style_guide: { tone: "Salt-worn" },
        project: { theme: "neon" },
      });

      expect(error).toEqual({
        error:
          'project failed, so nothing was saved: theme: Invalid option: expected one of "loreum"|"flat"|"fantasy"|"console"',
        failed: { list: "project" },
      });
      expect(await prisma.styleGuide.count({ where: { projectId } })).toBe(0);
    });

    it("reports the world's theme in get_project", async () => {
      await prisma.project.update({
        where: { id: projectId },
        data: { theme: "console" },
      });

      const project = await ro.run<{ theme: string }>("get_project");

      expect(project.data.theme).toBe("console");
    });

    it("keeps editing world settings after renaming the world in the same call", async () => {
      await write("world", {
        project: { name: "Tidewater" },
        timeline_config: { mode: "custom", start: 0, end: 500 },
      });

      expect(
        await prisma.project.findUniqueOrThrow({
          where: { id: projectId },
          select: { name: true, slug: true, timelineMode: true },
        }),
      ).toEqual({
        name: "Tidewater",
        slug: "tidewater",
        timelineMode: "custom",
      });
    });

    it("names the whole list, without an index, when the list itself is invalid", async () => {
      const error = await refused("tags", {
        create: Array.from({ length: 101 }, (_, i) => ({ name: `tag-${i}` })),
      });

      expect(error).toEqual({
        error:
          "create failed, so nothing was saved: Too big: expected array to have <=100 items",
        failed: { list: "create" },
      });
    });

    it("refuses an unknown field inside a nested object of an item", async () => {
      const error = await refused("entities", {
        create: [
          {
            type: "CHARACTER",
            name: "Ilsa",
            names: [{ name: "The Pilot", nickname: true }],
          },
        ],
      });

      expect(error).toEqual({
        error:
          'create[0] failed, so nothing was saved: names.0: unknown field "nickname"',
        failed: { list: "create", index: 0 },
      });
      expect(await entities()).toEqual([]);
    });

    it("refuses an empty world setting instead of recording a change of nothing", async () => {
      const before = await historyEntries();

      expect(await refused("world", { project: {} })).toEqual({
        error: "project failed, so nothing was saved: send at least one field",
        failed: { list: "project" },
      });
      expect(await historyEntries()).toEqual(before);
    });

    it("numbers chapters and scenes from 1", async () => {
      await rw.run("create_work", { title: "The Drowned Road" });

      const error = await refused("story", {
        create_chapters: [
          {
            workSlug: "the-drowned-road",
            title: "Low Tide",
            sequenceNumber: 0,
          },
        ],
      });

      expect(error).toEqual({
        error:
          "create_chapters[0] failed, so nothing was saved: sequenceNumber: Too small: expected number to be >=1",
        failed: { list: "create_chapters", index: 0 },
      });
    });

    it("refuses more than 100 changes across all lists of one call", async () => {
      const error = await refused("tags", {
        create: Array.from({ length: 100 }, (_, i) => ({ name: `tag-${i}` })),
        update: [{ tag: "tag-0", name: "renamed" }],
      });

      expect(error).toEqual({
        error:
          "tags failed, so nothing was saved: 101 changes is more than the 100 one call can make; split them across calls",
      });
      expect(await prisma.tag.count({ where: { projectId } })).toBe(0);
    });

    describe("plot structures", () => {
      type Listed = {
        builtIn: { key: string; beats: object[] }[];
        own: { id: string; name: string; beats: object[] }[];
      };
      const structures = async () =>
        (await rw.call<Listed>("list_plot_structures", {})).data;

      it("starts a plotline from a built-in structure, which one undo removes with its points", async () => {
        const { builtIn, own } = await structures();
        expect(builtIn.map(({ key, beats }) => [key, beats.length])).toEqual([
          ["HEROS_JOURNEY", 12],
          ["SAVE_THE_CAT", 15],
          ["SNOWFLAKE_METHOD", 10],
        ]);
        expect(own).toEqual([]);

        const { historyEntryId } = await write<Change>("story", {
          create_plotlines: [
            { name: "Main Arc", builtInStructure: "SAVE_THE_CAT" },
          ],
        });
        const plotline = await rw.call<{ plotPoints: object[] }>(
          "get_plotline",
          { plotlineSlug: "main-arc" },
        );
        expect(plotline.data.plotPoints).toHaveLength(15);
        expect(plotline.data.plotPoints[8]).toMatchObject({
          title: "Midpoint",
          label: "Midpoint",
          targetPosition: 0.5,
        });

        await write("undo_change", { entryId: historyEntryId });
        expect(await prisma.plotline.count()).toBe(0);
        expect(await prisma.plotPoint.count()).toBe(0);
      });

      it("saves, edits, uses, and deletes one of the world's own", async () => {
        await write("story", {
          create_plotlines: [
            { name: "Main Arc", builtInStructure: "HEROS_JOURNEY" },
          ],
        });
        await write("story", {
          save_plot_structures: [{ name: "Quest", plotlineSlug: "main-arc" }],
        });
        const [quest] = (await structures()).own;
        expect(quest).toMatchObject({ name: "Quest" });
        expect(quest!.beats).toHaveLength(12);

        await write("story", {
          update_plot_structures: [
            {
              structureId: quest!.id,
              beats: [{ name: "Departure", targetPosition: 0.1 }],
            },
          ],
        });
        await write("story", {
          create_plotlines: [{ name: "Side Arc", structureId: quest!.id }],
        });
        await write("delete", {
          items: [{ kind: "plot_structure", id: quest!.id }],
        });

        expect((await structures()).own).toEqual([]);
        const points = await prisma.plotPoint.findMany({
          where: { plotline: { slug: "side-arc" } },
          select: { title: true, targetPosition: true },
        });
        expect(points).toEqual([{ title: "Departure", targetPosition: 0.1 }]);
      });
    });

    it("creates a work and its chapters in one call, and one undo removes them newest first", async () => {
      const out = await write<
        Change<{ create_chapters: { title: string; sequenceNumber: number }[] }>
      >("story", {
        create_works: [{ title: "The Drowned Road" }],
        create_chapters: [
          { workSlug: "the-drowned-road", title: "Low Tide" },
          { workSlug: "the-drowned-road", title: "High Water" },
        ],
      });
      expect(
        out.results.create_chapters.map((c) => [c.title, c.sequenceNumber]),
      ).toEqual([
        ["Low Tide", 1],
        ["High Water", 2],
      ]);

      await write("undo_change", { entryId: out.historyEntryId });

      expect(await prisma.work.count({ where: { projectId } })).toBe(0);
      expect(
        await prisma.chapter.count({ where: { work: { projectId } } }),
      ).toBe(0);
    });

    describe("renames within one call", () => {
      it("refuses an era's old slug after the call renamed it, and saves nothing", async () => {
        await rw.run("create_era", {
          name: "Dawn",
          startDate: 100,
          endDate: 200,
        });

        const error = await refused("timeline", {
          update_eras: [{ eraSlug: "dawn", name: "First Light" }],
          shift_eras: [{ eraSlug: "dawn", amount: 10, unit: "year" }],
        });

        expect(error).toEqual({
          error:
            'shift_eras[0] failed, so nothing was saved: Era "dawn" was renamed to "first-light" earlier in this call; use "first-light".',
          failed: { list: "shift_eras", index: 0 },
        });
        expect(
          await prisma.era.findMany({
            where: { projectId },
            select: { slug: true },
          }),
        ).toEqual([{ slug: "dawn" }]);
      });

      it("refuses placing a new event in a renamed era by its old slug", async () => {
        await rw.run("create_era", {
          name: "Dawn",
          startDate: 100,
          endDate: 200,
        });

        const error = await refused("timeline", {
          update_eras: [{ eraSlug: "dawn", name: "First Light" }],
          create_events: [{ name: "Founding", date: "150", eraSlug: "dawn" }],
        });

        expect(error.failed).toEqual({ list: "create_events", index: 0 });
        expect(error.error).toBe(
          'create_events[0] failed, so nothing was saved: Era "dawn" was renamed to "first-light" earlier in this call; use "first-light".',
        );
      });

      it("accepts a name that a later item gives to another record", async () => {
        await rw.run("create_tag", { name: "a" });
        await rw.run("create_tag", { name: "b" });

        await write("tags", {
          update: [
            { tag: "a", name: "tmp" },
            { tag: "b", name: "a" },
            { tag: "a", color: "#ff0000" },
          ],
        });

        expect(
          await prisma.tag.findMany({
            where: { projectId },
            orderBy: { name: "asc" },
            select: { name: true, color: true },
          }),
        ).toEqual([
          { name: "a", color: "#ff0000" },
          { name: "tmp", color: null },
        ]);
      });

      it("edits the record that holds a slug now, after two renames swap it", async () => {
        const han = await rw.run<{ id: string }>("create_entity", {
          type: "CHARACTER",
          name: "Han",
        });
        const leia = await rw.run<{ id: string }>("create_entity", {
          type: "CHARACTER",
          name: "Leia",
        });

        await write("entities", {
          update: [
            { entitySlug: "han", name: "Solo" },
            { entitySlug: "leia", name: "Han" },
            { entitySlug: "han", summary: "Once Leia" },
          ],
        });

        expect(
          await prisma.entity.findMany({
            where: { projectId },
            orderBy: { name: "asc" },
            select: { id: true, name: true, summary: true },
          }),
        ).toEqual([
          { id: leia.data.id, name: "Han", summary: "Once Leia" },
          { id: han.data.id, name: "Solo", summary: null },
        ]);
      });

      it("names the latest name after a chain of renames", async () => {
        await rw.run("create_tag", { name: "a" });

        const error = await refused("tags", {
          update: [
            { tag: "a", name: "b" },
            { tag: "b", name: "c" },
            { tag: "a", color: "#ff0000" },
          ],
        });

        expect(error).toEqual({
          error:
            'update[2] failed, so nothing was saved: Tag "a" was renamed to "c" earlier in this call; use "c".',
          failed: { list: "update", index: 2 },
        });
      });

      it("accepts the new slug of a record the call renamed", async () => {
        await rw.run("create_era", {
          name: "Dawn",
          startDate: 100,
          endDate: 200,
        });

        await write("timeline", {
          update_eras: [{ eraSlug: "dawn", name: "First Light" }],
          create_events: [
            { name: "Founding", date: "150", eraSlug: "first-light" },
          ],
        });

        expect(
          await prisma.timelineEvent.findMany({
            where: { projectId },
            select: { name: true, era: { select: { slug: true } } },
          }),
        ).toEqual([{ name: "Founding", era: { slug: "first-light" } }]);
      });

      it("refuses a work's old slug for new chapters after the call renamed it", async () => {
        await rw.run("create_work", { title: "The Drowned Road" });

        const error = await refused("story", {
          update_works: [{ workSlug: "the-drowned-road", title: "Saltway" }],
          create_chapters: [
            { workSlug: "the-drowned-road", title: "Low Tide" },
          ],
        });

        expect(error).toEqual({
          error:
            'create_chapters[0] failed, so nothing was saved: Work "the-drowned-road" was renamed to "saltway" earlier in this call; use "saltway".',
          failed: { list: "create_chapters", index: 0 },
        });
        expect(
          await prisma.chapter.count({ where: { work: { projectId } } }),
        ).toBe(0);
      });

      it("refuses filing an article under a category's old name instead of creating it again", async () => {
        await rw.run("create_lore_category", { name: "Myths" });

        const error = await refused("lore", {
          update_categories: [{ category: "Myths", name: "Legends" }],
          create_articles: [
            { title: "The Drowned God", content: "Old.", category: "myths" },
          ],
        });

        expect(error).toEqual({
          error:
            'create_articles[0] failed, so nothing was saved: Lore category "myths" was renamed to "Legends" earlier in this call; use "Legends".',
          failed: { list: "create_articles", index: 0 },
        });
        expect(
          await prisma.loreCategory.findMany({
            where: { projectId },
            select: { name: true },
          }),
        ).toEqual([{ name: "Myths" }]);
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

    it("accepts 100 items in a list and rejects 101", async () => {
      const tag = (i: number) => ({ name: `tag-${i}` });
      const hundred = await write<Change<{ create: unknown[] }>>("tags", {
        create: Array.from({ length: 100 }, (_, i) => tag(i)),
      });
      expect(hundred.results.create).toHaveLength(100);

      const res = await rw.call("tags", {
        create: Array.from({ length: 101 }, (_, i) => tag(i + 100)),
      });
      expect(res.ok).toBe(false);
      expect(await prisma.tag.count({ where: { projectId } })).toBe(100);
    });

    it("skips empty lists sent alongside the lists with changes", async () => {
      const out = await write<Change>("tags", {
        create: [{ name: "pilot" }],
        update: [],
      });

      expect(Object.keys(out.results)).toEqual(["create"]);
      expect(await prisma.tag.count({ where: { projectId } })).toBe(1);
    });

    it("refuses a call whose lists are all empty", async () => {
      expect(await refused("tags", { create: [], update: [] })).toEqual({
        error:
          "tags failed, so nothing was saved: send at least one of: create, update",
      });
    });
  });

  describe("delete", () => {
    it("refuses an unknown field in a delete item, naming the known ones", async () => {
      const error = await refused("delete", {
        items: [{ kind: "tag", name: "unresolved", force: true }],
      });

      expect(error).toEqual({
        error:
          'items[0] failed, so nothing was saved: unknown field "force"; known: kind, slug, id, name, characterSlug, locationSlug, entities, moveTo',
        failed: { list: "items", index: 0 },
      });
    });

    async function seed() {
      for (const name of ["Ilsa", "Oren"]) {
        await rw.run("create_entity", { type: "CHARACTER", name });
      }
      const relationship = await rw.run<{ id: string }>("create_relationship", {
        sourceEntitySlug: "ilsa",
        targetEntitySlug: "oren",
        label: "Rival of",
        targetLabel: "Rival of",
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
  });

  describe("memberships", () => {
    async function guildWithIlsa() {
      const ilsa = await rw.run<{ id: string }>("create_entity", {
        type: "CHARACTER",
        name: "Ilsa",
      });
      const guild = await rw.run<{ id: string }>("create_entity", {
        type: "ORGANIZATION",
        name: "Guild",
      });
      return { ilsaId: ilsa.data.id, guildId: guild.data.id };
    }

    const ilsaRef = (id: string) => ({
      id,
      name: "Ilsa",
      slug: "ilsa",
      type: "CHARACTER",
    });
    const guildRef = (id: string) => ({
      id,
      name: "Guild",
      slug: "guild",
      type: "ORGANIZATION",
    });
    // Tool results leave out null fields, createdAt, and projectId.
    const year10 = { date: "0010-01-01", needsEvent: false };

    it("adds a member as a membership relationship with the role as its label", async () => {
      const { ilsaId, guildId } = await guildWithIlsa();

      const out = await write<Change<{ add_members: unknown[] }>>("entities", {
        add_members: [
          {
            organizationSlug: "guild",
            characterSlug: "ilsa",
            role: "Captain",
            start: { date: "0010-01-01" },
          },
        ],
      });

      expect(out.results.add_members).toEqual([
        {
          id: expect.any(String),
          sourceEntityId: ilsaId,
          targetEntityId: guildId,
          kind: "membership",
          label: "Captain",
          targetLabel: "Has member",
          bidirectional: false,
          secret: false,
          start: year10,
          period: { start: 10 },
          sourceEntity: ilsaRef(ilsaId),
          targetEntity: guildRef(guildId),
        },
      ]);
    });

    it("refuses a second open membership of the same pair", async () => {
      await guildWithIlsa();
      const first = await rw.run<{ id: string }>("add_org_member", {
        organizationSlug: "guild",
        characterSlug: "ilsa",
      });

      const error = await refused("entities", {
        add_members: [{ organizationSlug: "guild", characterSlug: "ilsa" }],
      });

      expect(error).toEqual({
        error: `add_members[0] failed, so nothing was saved: This membership of Ilsa in Guild overlaps another one (relationship ${first.data.id}). Memberships of the same pair can't overlap; end one before the other starts.`,
        failed: { list: "add_members", index: 0 },
      });
      expect(await prisma.relationship.count({ where: { projectId } })).toBe(1);
    });

    it("takes a character out of an organization and keeps both entities", async () => {
      await guildWithIlsa();
      await rw.run("add_org_member", {
        organizationSlug: "guild",
        characterSlug: "ilsa",
        role: "Captain",
      });

      const out = await write<Change<unknown[]>>("delete", {
        items: [{ kind: "org_member", slug: "guild", characterSlug: "ilsa" }],
      });

      expect(out.results).toEqual([
        'Deleted the membership of "ilsa" in "guild".',
      ]);
      expect(await prisma.relationship.count({ where: { projectId } })).toBe(0);
      expect((await entities()).map((e) => e.slug)).toEqual(["guild", "ilsa"]);
    });

    it("refuses to take out a character with two memberships, naming both relationship ids", async () => {
      await guildWithIlsa();
      const left = await rw.run<{ id: string }>("add_org_member", {
        organizationSlug: "guild",
        characterSlug: "ilsa",
        end: { date: "0010-01-01" },
      });
      const rejoined = await rw.run<{ id: string }>("add_org_member", {
        organizationSlug: "guild",
        characterSlug: "ilsa",
        start: { date: "0010-01-01" },
      });
      const [firstId, secondId] = [left.data.id, rejoined.data.id].sort();

      const error = await refused("delete", {
        items: [{ kind: "org_member", slug: "guild", characterSlug: "ilsa" }],
      });

      expect(error).toEqual({
        error: `items[0] failed, so nothing was saved: Ilsa has 2 memberships in Guild (relationships ${firstId}, ${secondId}). Delete one by its relationship id instead.`,
        failed: { list: "items", index: 0 },
      });
      expect(await prisma.relationship.count({ where: { projectId } })).toBe(2);
    });

    it("creates a relationship with a kind, an other-side label, and a start, and reads them back", async () => {
      const { ilsaId, guildId } = await guildWithIlsa();

      const created = await rw.run<{ id: string }>("create_relationship", {
        sourceEntitySlug: "ilsa",
        targetEntitySlug: "guild",
        kind: "membership",
        label: "Founder of",
        targetLabel: "Founded by",
        start: { date: "0010-01-01" },
      });
      const listed = await rw.call<unknown[]>("list_relationships", {});

      expect(listed.data).toEqual([
        {
          id: created.data.id,
          sourceEntityId: ilsaId,
          targetEntityId: guildId,
          kind: "membership",
          label: "Founder of",
          targetLabel: "Founded by",
          bidirectional: false,
          secret: false,
          start: year10,
          period: { start: 10 },
          sourceEntity: ilsaRef(ilsaId),
          targetEntity: guildRef(guildId),
        },
      ]);
    });

    it("updates a relationship's kind, other-side label, and end", async () => {
      const { ilsaId, guildId } = await guildWithIlsa();
      const created = await rw.run<{ id: string }>("create_relationship", {
        sourceEntitySlug: "ilsa",
        targetEntitySlug: "guild",
        label: "Member of",
        targetLabel: "Includes",
      });

      const updated = await rw.run<Record<string, unknown>>(
        "update_relationship",
        {
          relationshipId: created.data.id,
          kind: "membership",
          targetLabel: "Has member",
          end: { date: "0010-01-01" },
        },
      );

      expect(updated.data).toEqual({
        id: created.data.id,
        sourceEntityId: ilsaId,
        targetEntityId: guildId,
        kind: "membership",
        label: "Member of",
        targetLabel: "Has member",
        bidirectional: false,
        secret: false,
        end: year10,
        period: { end: 10 },
        sourceEntity: ilsaRef(ilsaId),
        targetEntity: guildRef(guildId),
      });
    });
  });

  describe("relationship labels", () => {
    async function ilsaAndOren() {
      for (const name of ["Ilsa", "Oren"]) {
        await rw.run("create_entity", { type: "CHARACTER", name });
      }
    }

    /** A relationship saved before each side had a label: only the source's. */
    async function oneLabelRelationship() {
      await ilsaAndOren();
      const [ilsa, oren] = await prisma.entity.findMany({
        where: { projectId },
        orderBy: { name: "asc" },
      });
      const created = await prisma.relationship.create({
        data: {
          projectId,
          sourceEntityId: ilsa!.id,
          targetEntityId: oren!.id,
          label: "Rival of",
        },
      });
      return { id: created.id, ilsaId: ilsa!.id, orenId: oren!.id };
    }

    it("refuses a relationship without the other side's label", async () => {
      await ilsaAndOren();

      const error = await refused("relationships", {
        create: [
          {
            sourceEntitySlug: "ilsa",
            targetEntitySlug: "oren",
            label: "Rival of",
          },
        ],
      });

      expect(error).toEqual({
        error:
          "create[0] failed, so nothing was saved: The other-side label can't be empty. When the relationship reads the same both ways, send the label again as the other-side label.",
        failed: { list: "create", index: 0 },
      });
      expect(await prisma.relationship.count({ where: { projectId } })).toBe(0);
    });

    it("gives both sides the label when an agent sends the deprecated bidirectional", async () => {
      await ilsaAndOren();

      const out = await write<Change<{ create: { id: string }[] }>>(
        "relationships",
        {
          create: [
            {
              sourceEntitySlug: "ilsa",
              targetEntitySlug: "oren",
              label: "Married to",
              bidirectional: true,
            },
          ],
        },
      );

      const stored = await prisma.relationship.findUniqueOrThrow({
        where: { id: out.results.create[0]!.id },
      });
      expect([stored.label, stored.targetLabel]).toEqual([
        "Married to",
        "Married to",
      ]);
    });

    it("refuses a label change on an older relationship that has only the source's label", async () => {
      const { id } = await oneLabelRelationship();

      const error = await refused("relationships", {
        update: [{ relationshipId: id, label: "Enemy of" }],
      });

      expect(error).toEqual({
        error:
          "update[0] failed, so nothing was saved: The other-side label can't be empty. When the relationship reads the same both ways, send the label again as the other-side label.",
        failed: { list: "update", index: 0 },
      });
      const stored = await prisma.relationship.findUniqueOrThrow({
        where: { id },
      });
      expect([stored.label, stored.targetLabel]).toEqual(["Rival of", null]);
    });

    it("saves a period on an older relationship that has only the source's label", async () => {
      const { id, ilsaId, orenId } = await oneLabelRelationship();

      const out = await write<Change<{ update: unknown[] }>>("relationships", {
        // A client that resends the stored null other-side label still saves.
        update: [
          {
            relationshipId: id,
            targetLabel: null,
            start: { date: "0010-01-01" },
          },
        ],
      });

      // Tool results leave out null fields, so the missing targetLabel is absent.
      expect(out.results.update).toEqual([
        {
          id,
          sourceEntityId: ilsaId,
          targetEntityId: orenId,
          kind: "general",
          label: "Rival of",
          bidirectional: false,
          secret: false,
          start: { date: "0010-01-01", needsEvent: false },
          period: { start: 10 },
          sourceEntity: {
            id: ilsaId,
            name: "Ilsa",
            slug: "ilsa",
            type: "CHARACTER",
          },
          targetEntity: {
            id: orenId,
            name: "Oren",
            slug: "oren",
            type: "CHARACTER",
          },
        },
      ]);
    });
  });

  describe("undo_change", () => {
    it("explains a refused undo of a one-rename call as a rename", async () => {
      await rw.run("create_entity", { type: "CHARACTER", name: "Ilsa Vane" });
      const article = await rw.run<{ slug: string }>("create_lore_article", {
        title: "The Crossing",
        content: "Flown by [[Ilsa Vane]].",
      });
      const out = await write<Change>("entities", {
        update: [{ entitySlug: "ilsa-vane", name: "Ilsa Marrow" }],
      });
      await rw.run("update_lore_article", {
        articleSlug: article.data.slug,
        content: "Flown by [[Ilsa Marrow]] at night.",
      });

      expect(
        await refused("undo_change", { entryId: out.historyEntryId }),
      ).toEqual({
        error:
          "This rename can't be undone: \"The Crossing\" changed after the rename, so its links can't be put back safely. Undo that change first.",
      });
    });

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
          'This change can\'t be undone: "Oren" changed after it. Undo that change first.',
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
            summary: "Added summary",
            record: { kind: "character", name: "Ilsa" },
            targetModel: "Entity",
            targetId: ilsa.id,
            changes: [
              expect.objectContaining({ field: "summary", label: "Summary" }),
            ],
            actor: { type: "api_key", label: "rw", person: "Test User" },
            contributors: ["Test User"],
            operationId: expect.any(String),
            batch: true,
            reversible: true,
            undoes: 1,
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
