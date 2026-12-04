import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
  vi,
} from "vitest";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import {
  EntitlementsService,
  PLAN_LIMITS,
} from "../billing/entitlements.service";

/**
 * The batch tool (several writes as one all-or-nothing change and one history
 * entry) and the history tools (list_history, undo_change).
 */
describe("MCP batch and history tools (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let projectId: string;
  let keyId: string;
  let projectSlug: string;
  let rwKey: string;
  let roKey: string;
  let rw: TestMcpClient;
  let ro: TestMcpClient;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await cleanDatabase(prisma);
    const { user } = await createAuthenticatedUser(prisma, module, {
      email: "mcp-batch@example.com",
    });
    const project = await module
      .get(ProjectsService)
      .create(user.id, { name: "Batch World" });
    projectId = project.id;
    const keys = module.get(ApiKeysService);
    const key = await keys.create(project.id, user.id, {
      name: "rw",
      permissions: "READ_WRITE",
    });
    keyId = key.id;
    projectSlug = project.slug;
    rwKey = key.key;
    rw = new TestMcpClient(app, `/v1/mcp/${project.slug}`, key.key);
    const readOnly = await keys.create(project.id, user.id, {
      name: "ro",
      permissions: "READ_ONLY",
    });
    roKey = readOnly.key;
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
    const res = await rw.call<{ error: string; failedOperation?: unknown }>(
      name,
      args,
    );
    expect(res.ok).toBe(false);
    return res.data;
  }

  type BatchResult = {
    historyEntryId: string;
    results: { tool: string; result: Record<string, unknown> | string }[];
  };

  async function contentCounts() {
    const [entities, relationships, works, chapters, ledgerEntries] =
      await Promise.all([
        prisma.entity.count({ where: { projectId } }),
        prisma.relationship.count({ where: { projectId } }),
        prisma.work.count({ where: { projectId } }),
        prisma.chapter.count({ where: { work: { projectId } } }),
        prisma.ledgerEntry.count({ where: { projectId } }),
      ]);
    return { entities, relationships, works, chapters, ledgerEntries };
  }

  describe("batch", () => {
    it("links records created earlier in the batch through $ref and saves them all", async () => {
      const out = await write<BatchResult>("batch", {
        operations: [
          { tool: "create_entity", args: { type: "CHARACTER", name: "Ilsa" } },
          {
            tool: "create_entity",
            args: { type: "ORGANIZATION", name: "Tidewardens" },
          },
          {
            tool: "create_relationship",
            args: {
              sourceEntitySlug: { $ref: "0.slug" },
              targetEntitySlug: { $ref: "1.slug" },
              label: "Member of",
            },
          },
          {
            tool: "add_org_member",
            args: {
              organizationSlug: { $ref: "1.slug" },
              characterSlug: { $ref: "0.slug" },
              role: "Captain",
            },
          },
        ],
      });

      expect(out.results.map((r) => r.tool)).toEqual([
        "create_entity",
        "create_entity",
        "create_relationship",
        "add_org_member",
      ]);
      expect(out.results[0]!.result).toMatchObject({
        name: "Ilsa",
        slug: "ilsa",
      });
      expect(out.results[3]!.result).toEqual({
        organization: { slug: "tidewardens", name: "Tidewardens" },
        members: [{ slug: "ilsa", name: "Ilsa", role: "Captain" }],
      });
      const relationship = await prisma.relationship.findFirstOrThrow({
        where: { projectId },
        select: {
          label: true,
          sourceEntity: { select: { slug: true } },
          targetEntity: { select: { slug: true } },
        },
      });
      expect(relationship).toEqual({
        label: "Member of",
        sourceEntity: { slug: "ilsa" },
        targetEntity: { slug: "tidewardens" },
      });
    });

    it("records the batch as one operation opened by a batch entry", async () => {
      const out = await write<BatchResult>("batch", {
        operations: [
          { tool: "create_work", args: { title: "The Drowned Road" } },
          {
            tool: "create_chapter",
            args: { workSlug: { $ref: "0.slug" }, title: "Low Tide" },
          },
        ],
      });

      const entries = await prisma.ledgerEntry.findMany({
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
      const actor = { actorType: "api_key", actorId: keyId };
      expect(entries).toEqual([
        {
          id: out.historyEntryId,
          operation: "CREATE",
          targetModel: "Work",
          operationId: out.historyEntryId,
          batch: true,
          ...actor,
        },
        {
          id: expect.any(String),
          operation: "CREATE",
          targetModel: "Chapter",
          operationId: out.historyEntryId,
          batch: false,
          ...actor,
        },
      ]);
    });

    it("saves nothing when an operation in the middle fails, and names it", async () => {
      const before = await contentCounts();

      const error = await refused("batch", {
        operations: [
          { tool: "create_entity", args: { type: "CHARACTER", name: "Ilsa" } },
          {
            tool: "create_relationship",
            args: {
              sourceEntitySlug: { $ref: "0.slug" },
              targetEntitySlug: "nobody",
              label: "Rival of",
            },
          },
          { tool: "create_work", args: { title: "Never Written" } },
        ],
      });

      expect(error).toEqual({
        error:
          "Operation 1 (create_relationship) failed: Entity not found. Nothing was saved.",
        failedOperation: { index: 1, tool: "create_relationship" },
      });
      expect(await contentCounts()).toEqual(before);
    });

    it("reports invalid arguments of an operation with its index", async () => {
      const error = await refused("batch", {
        operations: [
          { tool: "create_work", args: { title: "Fine" } },
          { tool: "create_entity", args: { type: "DRAGON", name: "Smaug" } },
        ],
      });

      expect(error.failedOperation).toEqual({
        index: 1,
        tool: "create_entity",
      });
      expect(error.error).toMatch(
        /^Operation 1 \(create_entity\) failed: .*type.* Nothing was saved\.$/s,
      );
      expect(await prisma.work.count({ where: { projectId } })).toBe(0);
    });

    it("refuses a $ref to the operation itself or a later one", async () => {
      const error = await refused("batch", {
        operations: [
          {
            tool: "create_relationship",
            args: {
              sourceEntitySlug: { $ref: "1.slug" },
              targetEntitySlug: "x",
              label: "Ally",
            },
          },
          { tool: "create_entity", args: { type: "CHARACTER", name: "Ilsa" } },
        ],
      });

      expect(error).toEqual({
        error:
          'Operation 0 (create_relationship) failed: $ref "1.slug" points at operation 1, but only operations before this one (0 to -1) can be referenced. Nothing was saved.',
        failedOperation: { index: 0, tool: "create_relationship" },
      });
    });

    it("refuses a $ref path that doesn't exist in the earlier result", async () => {
      const error = await refused("batch", {
        operations: [
          { tool: "create_entity", args: { type: "CHARACTER", name: "Ilsa" } },
          {
            tool: "update_entity",
            args: { entitySlug: { $ref: "0.handle" }, summary: "A pilot" },
          },
        ],
      });

      expect(error.error).toBe(
        'Operation 1 (update_entity) failed: $ref "0.handle" doesn\'t match anything: the result at "0" has no "handle". Nothing was saved.',
      );
      expect(await prisma.entity.count({ where: { projectId } })).toBe(0);
    });

    it("refuses a $ref path that names a built-in object property rather than a result field", async () => {
      const error = await refused("batch", {
        operations: [
          { tool: "create_entity", args: { type: "CHARACTER", name: "Ilsa" } },
          {
            tool: "update_entity",
            args: { entitySlug: { $ref: "0.constructor" }, summary: "A pilot" },
          },
        ],
      });

      expect(error).toEqual({
        error:
          'Operation 1 (update_entity) failed: $ref "0.constructor" doesn\'t match anything: the result at "0" has no "constructor". Nothing was saved.',
        failedOperation: { index: 1, tool: "update_entity" },
      });
      expect(await prisma.entity.count({ where: { projectId } })).toBe(0);
    });

    it("refuses read tools, unknown tools, upload_image, undo_change, and itself before writing anything", async () => {
      const cases: [string, string][] = [
        [
          "get_project",
          "get_project only reads; batch runs write tools. Call it on its own.",
        ],
        ["make_coffee", "There is no write tool called make_coffee."],
        [
          "upload_image",
          "upload_image can't run inside a batch. Call it on its own.",
        ],
        [
          "undo_change",
          "undo_change can't run inside a batch. Call it on its own.",
        ],
        ["batch", "batch can't run inside a batch. Call it on its own."],
      ];
      for (const [tool, reason] of cases) {
        const error = await refused("batch", {
          operations: [
            { tool: "create_work", args: { title: "Too Early" } },
            { tool, args: {} },
          ],
        });
        expect(error).toEqual({
          error: `Operation 1 (${tool}) failed: ${reason} Nothing was saved.`,
          failedOperation: { index: 1, tool },
        });
      }
      expect(await contentCounts()).toMatchObject({
        works: 0,
        ledgerEntries: 0,
      });
    });

    it("accepts 100 operations and rejects 101 or none", async () => {
      const operation = (i: number) => ({
        tool: "create_tag",
        args: { name: `tag-${i}` },
      });
      const hundred = await write<BatchResult>("batch", {
        operations: Array.from({ length: 100 }, (_, i) => operation(i)),
      });
      expect(hundred.results).toHaveLength(100);
      expect(await prisma.tag.count({ where: { projectId } })).toBe(100);

      for (const operations of [
        Array.from({ length: 101 }, (_, i) => operation(i + 100)),
        [],
      ]) {
        const res = await rw.call("batch", { operations });
        expect(res.ok).toBe(false);
      }
      expect(await prisma.tag.count({ where: { projectId } })).toBe(100);
    });

    it("keeps editing world settings after renaming the world in the same batch", async () => {
      await write<BatchResult>("batch", {
        operations: [
          { tool: "update_project", args: { name: "Tidewater" } },
          {
            tool: "update_timeline_config",
            args: { mode: "custom", start: 0, end: 500 },
          },
        ],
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

    it("runs a rename and its reference rewrites inside the batch", async () => {
      await write("create_entity", { type: "CHARACTER", name: "Ilsa Vane" });

      await write<BatchResult>("batch", {
        operations: [
          {
            tool: "create_lore_article",
            args: {
              title: "The Vane Line",
              content: "Founded by [[Ilsa Vane]].",
            },
          },
          {
            tool: "update_entity",
            args: { entitySlug: "ilsa-vane", name: "Ilsa Marrow" },
          },
        ],
      });

      const article = await prisma.loreArticle.findFirstOrThrow({
        where: { projectId },
        select: { content: true },
      });
      expect(article.content).toBe("Founded by [[Ilsa Marrow]].");
    });
  });

  describe("the plan's history cap", () => {
    // A plan that keeps 3 history entries, so a small batch can exceed it.
    function capHistoryAt(maxHistoryEntries: number) {
      vi.spyOn(module.get(EntitlementsService), "limits").mockResolvedValue({
        ...PLAN_LIMITS.FREE,
        maxHistoryEntries,
      });
    }

    it("refuses a batch whose renames rewrite more links than the history keeps, saving nothing", async () => {
      await write("create_entity", { type: "CHARACTER", name: "Ilsa Vane" });
      for (const title of ["Tides", "Harbors", "Storms"]) {
        await write("create_lore_article", {
          title,
          content: "Told by [[Ilsa Vane]].",
        });
      }
      const entriesBefore = await prisma.ledgerEntry.count({
        where: { projectId },
      });
      capHistoryAt(3);

      const error = await refused("batch", {
        operations: [
          {
            tool: "update_entity",
            args: { entitySlug: "ilsa-vane", name: "Ilsa Marrow" },
          },
        ],
      });

      expect(error).toEqual({
        error:
          "This batch would add 4 entries to the world's history, more than the 3 its plan keeps, so it couldn't be undone. Split it into smaller batches. Nothing was saved.",
      });
      expect(
        await prisma.entity.findMany({
          where: { projectId },
          select: { name: true },
        }),
      ).toEqual([{ name: "Ilsa Vane" }]);
      expect(
        await prisma.loreArticle.findMany({
          where: { projectId },
          select: { content: true },
        }),
      ).toEqual([
        { content: "Told by [[Ilsa Vane]]." },
        { content: "Told by [[Ilsa Vane]]." },
        { content: "Told by [[Ilsa Vane]]." },
      ]);
      expect(await prisma.ledgerEntry.count({ where: { projectId } })).toBe(
        entriesBefore,
      );
    });

    it("saves a batch whose history fills the cap exactly, and undoes it", async () => {
      capHistoryAt(3);

      const out = await write<BatchResult>("batch", {
        operations: ["Ilsa", "Oren", "Tamsin"].map((name) => ({
          tool: "create_entity",
          args: { type: "CHARACTER", name },
        })),
      });
      await write("undo_change", { entryId: out.historyEntryId });

      expect(await prisma.entity.count({ where: { projectId } })).toBe(0);
    });
  });

  describe("undo_change", () => {
    it("undoes a whole batch in one step, newest change first", async () => {
      const before = await contentCounts();
      const out = await write<BatchResult>("batch", {
        operations: [
          { tool: "create_work", args: { title: "The Drowned Road" } },
          {
            tool: "create_chapter",
            args: { workSlug: { $ref: "0.slug" }, title: "Low Tide" },
          },
          { tool: "create_entity", args: { type: "CHARACTER", name: "Ilsa" } },
          {
            tool: "update_entity",
            args: { entitySlug: { $ref: "2.slug" }, summary: "A pilot" },
          },
        ],
      });

      const undo = await write<{ operation: string; undoOfEntryId: string }>(
        "undo_change",
        { entryId: out.historyEntryId },
      );

      expect(undo).toMatchObject({
        operation: "UNDO",
        undoOfEntryId: out.historyEntryId,
      });
      const after = await contentCounts();
      expect({ ...after, ledgerEntries: undefined }).toEqual({
        ...before,
        ledgerEntries: undefined,
      });
      expect(
        await prisma.ledgerEntry.count({
          where: { projectId, operationId: out.historyEntryId },
        }),
      ).toBe(4);
      expect(
        await prisma.ledgerEntry.count({
          where: {
            projectId,
            operationId: out.historyEntryId,
            undoneByEntryId: null,
          },
        }),
      ).toBe(0);
    });

    it("refuses to undo a batch when one of its records changed afterwards", async () => {
      const out = await write<BatchResult>("batch", {
        operations: [
          { tool: "create_entity", args: { type: "CHARACTER", name: "Ilsa" } },
          { tool: "create_entity", args: { type: "CHARACTER", name: "Oren" } },
        ],
      });
      await write("update_entity", { entitySlug: "oren", summary: "Later" });

      const error = await refused("undo_change", {
        entryId: out.historyEntryId,
      });

      expect(error).toEqual({
        error:
          'This batch can\'t be undone: "Oren" changed after the batch. Undo that change first.',
      });
      expect(await prisma.entity.count({ where: { projectId } })).toBe(2);
    });

    it("restores a deleted entity", async () => {
      await write("create_entity", { type: "CHARACTER", name: "Ilsa" });
      await write("delete_entity", { entitySlug: "ilsa" });
      const [deletion] = await prisma.ledgerEntry.findMany({
        where: { projectId, operation: "DELETE" },
        select: { id: true },
      });

      await write("undo_change", { entryId: deletion!.id });

      expect(
        await prisma.entity.findMany({
          where: { projectId },
          select: { name: true, slug: true },
        }),
      ).toEqual([{ name: "Ilsa", slug: "ilsa" }]);
    });

    it("uses the same conflict messages as the web app's undo", async () => {
      await write("create_entity", { type: "CHARACTER", name: "Ilsa" });
      await write("update_entity", { entitySlug: "ilsa", summary: "First" });
      await write("update_entity", { entitySlug: "ilsa", summary: "Second" });
      const [first, second] = await prisma.ledgerEntry.findMany({
        where: { projectId, operation: "UPDATE" },
        orderBy: { sequence: "asc" },
        select: { id: true },
      });

      expect(await refused("undo_change", { entryId: first!.id })).toEqual({
        error:
          "This item was changed after this entry; undo the later change first.",
      });
      await write("undo_change", { entryId: second!.id });
      expect(await refused("undo_change", { entryId: second!.id })).toEqual({
        error: "This change has already been undone.",
      });
      expect(await refused("undo_change", { entryId: "missing" })).toEqual({
        error: "Ledger entry not found",
      });
    });
  });

  describe("list_history", () => {
    it("lists who changed what, newest first, filtered to one record and paged", async () => {
      const ilsa = await write<{ id: string }>("create_entity", {
        type: "CHARACTER",
        name: "Ilsa",
      });
      await write("create_entity", { type: "CHARACTER", name: "Oren" });
      await write("update_entity", { entitySlug: "ilsa", summary: "A pilot" });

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
            batch: false,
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

  describe("history access by credential", () => {
    const rest = (method: "get" | "post", path: string, key: string) =>
      request(app.getHttpServer())
        [method](`/v1/projects/${projectSlug}/history${path}`)
        .set("Authorization", `Bearer ${key}`);

    async function entityWithEdit() {
      const ilsa = await write<{ id: string }>("create_entity", {
        type: "CHARACTER",
        name: "Ilsa",
      });
      await write("update_entity", { entitySlug: "ilsa", summary: "A pilot" });
      const edit = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, operation: "UPDATE" },
        select: { id: true },
      });
      return { entityId: ilsa.id, editId: edit.id };
    }

    it("lets a read-only connection list history but not undo or batch", async () => {
      const { entityId } = await entityWithEdit();

      const tools = await ro.listTools();
      const page = await ro.call<{
        entries: { operation: string; targetId: string }[];
        total: number;
      }>("list_history", { targetModel: "Entity", targetId: entityId });

      expect({
        listHistory: tools.includes("list_history"),
        undoChange: tools.includes("undo_change"),
        batch: tools.includes("batch"),
        batchDelete: tools.includes("batch_delete"),
      }).toEqual({
        listHistory: true,
        undoChange: false,
        batch: false,
        batchDelete: false,
      });
      expect(page.ok).toBe(true);
      expect({
        total: page.data.total,
        entries: page.data.entries.map((e) => [e.operation, e.targetId]),
      }).toEqual({
        total: 2,
        entries: [
          ["UPDATE", entityId],
          ["CREATE", entityId],
        ],
      });
    });

    it("lets a read-only API key read history over REST but not undo", async () => {
      const { entityId, editId } = await entityWithEdit();

      const list = await rest(
        "get",
        `?targetModel=Entity&targetId=${entityId}`,
        roKey,
      ).expect(200);
      const one = await rest("get", `/${editId}`, roKey).expect(200);
      const undo = await rest("post", `/${editId}/undo`, roKey).expect(403);

      expect({
        listed: list.body.entries.map(
          (e: { operation: string; id: string }) => e.operation,
        ),
        total: list.body.total,
        one: one.body.id,
        undo: undo.body.message,
      }).toEqual({
        listed: ["UPDATE", "CREATE"],
        total: 2,
        one: editId,
        undo: "This API key is read-only",
      });
      expect(
        await prisma.entity.findUniqueOrThrow({
          where: { id: entityId },
          select: { summary: true },
        }),
      ).toEqual({ summary: "A pilot" });
      expect(
        await prisma.ledgerEntry.count({
          where: { projectId, operation: "UNDO" },
        }),
      ).toBe(0);
    });

    it("lets a read-write API key read history and undo over REST", async () => {
      const { entityId, editId } = await entityWithEdit();

      const list = await rest(
        "get",
        `?targetModel=Entity&targetId=${entityId}`,
        rwKey,
      ).expect(200);
      const undo = await rest("post", `/${editId}/undo`, rwKey).expect(200);

      expect({
        total: list.body.total,
        undo: [undo.body.operation, undo.body.undoOfEntryId],
      }).toEqual({ total: 2, undo: ["UNDO", editId] });
      expect(
        await prisma.entity.findUniqueOrThrow({
          where: { id: entityId },
          select: { summary: true },
        }),
      ).toEqual({ summary: null });
    });
  });
});
