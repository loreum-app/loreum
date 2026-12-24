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
 * The plan's history cap applied to write calls, and who can read and undo
 * the history: read-only credentials list it, read-write ones also undo.
 */
describe("MCP history: the plan's cap and access by credential (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let projectId: string;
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
      email: "mcp-history@example.com",
    });
    const project = await module
      .get(ProjectsService)
      .create(user.id, { name: "History World" });
    projectId = project.id;
    const keys = module.get(ApiKeysService);
    const key = await keys.create(project.id, user.id, {
      name: "rw",
      permissions: "READ_WRITE",
    });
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
    const res = await rw.run<T>(name, args);
    expect(res.ok, res.text).toBe(true);
    return res.data;
  }

  async function refused(name: string, args: object) {
    const res = await rw.call<{ error: string }>(name, args);
    expect(res.ok).toBe(false);
    return res.data;
  }

  describe("the plan's history cap", () => {
    // A plan that keeps 3 history entries, so a small batch can exceed it.
    function capHistoryAt(maxHistoryEntries: number) {
      vi.spyOn(module.get(EntitlementsService), "limits").mockResolvedValue({
        ...PLAN_LIMITS.FREE,
        maxHistoryEntries,
      });
    }

    it("refuses a call whose rename rewrites more links than the history keeps, saving nothing", async () => {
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

      const error = await refused("entities", {
        update: [{ entitySlug: "ilsa-vane", name: "Ilsa Marrow" }],
      });

      expect(error).toEqual({
        error:
          "entities failed, so nothing was saved: these changes would add 4 entries to the world's history, more than the 3 its plan keeps, so they couldn't be undone; split them across smaller calls",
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

    it("saves a call whose history fills the cap exactly, and undoes it", async () => {
      capHistoryAt(3);

      const out = await write<{ historyEntryId: string }>("entities", {
        create: ["Ilsa", "Oren", "Tamsin"].map((name) => ({
          type: "CHARACTER",
          name,
        })),
      });
      await write("undo_change", { entryId: out.historyEntryId });

      expect(await prisma.entity.count({ where: { projectId } })).toBe(0);
    });
  });

  it("tells which secret section the undo of a delete doesn't share again", async () => {
    const article = await write<{ id: string }>("create_lore_article", {
      title: "Tides",
      content: "Open.",
    });
    const kael = await write<{ id: string }>("create_entity", {
      type: "CHARACTER",
      name: "Kael",
    });
    await prisma.textSection.create({
      data: {
        id: "heir",
        projectId,
        loreArticleId: article.id,
        field: "content",
        body: "Kael is the heir.",
        knowledgeGrants: {
          create: { audience: "CHARACTER", characterId: kael.id },
        },
      },
    });
    const deleted = await write<{ historyEntryId: string }>("delete", {
      items: [{ kind: "entity", slug: "kael" }],
    });
    await prisma.ledgerEntry.create({
      data: {
        projectId,
        operation: "UPDATE",
        targetModel: "LoreArticle",
        targetId: article.id,
        beforeData: { content: "Open.", sectionTexts: ["other words"] },
        afterData: { content: "Opened." },
        actorType: "user",
        actorId: "dana",
      },
    });

    const undone = await write<{ notices: string[] }>("undo_change", {
      entryId: deleted.historyEntryId,
    });

    expect(undone.notices).toEqual([
      'Not shared again: a secret section of the lore article "Tides", because its words may have changed since the deletion.',
    ]);
    expect(await prisma.knowledgeGrant.count()).toBe(0);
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

    it("lets a read-only connection list history but not undo or write", async () => {
      const { entityId } = await entityWithEdit();

      const tools = await ro.listTools();
      const page = await ro.call<{
        entries: { operation: string; targetId: string }[];
        total: number;
      }>("list_history", { targetModel: "Entity", targetId: entityId });

      expect({
        listHistory: tools.includes("list_history"),
        undoChange: tools.includes("undo_change"),
        entities: tools.includes("entities"),
      }).toEqual({
        listHistory: true,
        undoChange: false,
        entities: false,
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
