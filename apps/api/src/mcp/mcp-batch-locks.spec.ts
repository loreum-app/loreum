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
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { lockRenames } from "../audit/record-snapshot";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const BUSY =
  "Another change to this world is in progress. Try again in a moment.";

/**
 * Batches take the world's rename lock, so they run one at a time with each
 * other and with renames. Waiting for it must not tie up the API: a batch
 * waits without holding a database connection, and any other wait for a
 * lock gives up after the lock timeout with an error the client can retry.
 */
describe("MCP batches on a busy world (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let ledger: AuditLedgerService;
  let projectId: string;
  let projectSlug: string;
  let rwKey: string;
  let rw: TestMcpClient;

  beforeAll(async () => {
    // Short enough that a test can outwait it.
    process.env.DATABASE_LOCK_TIMEOUT_MS = "2000";
    ({ app, prisma, module } = await createTestApp());
    ledger = module.get(AuditLedgerService);
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await cleanDatabase(prisma);
    const { user } = await createAuthenticatedUser(prisma, module, {
      email: "mcp-batch-locks@example.com",
    });
    const project = await module
      .get(ProjectsService)
      .create(user.id, { name: "Busy World" });
    projectId = project.id;
    projectSlug = project.slug;
    const key = await module.get(ApiKeysService).create(project.id, user.id, {
      name: "rw",
      permissions: "READ_WRITE",
    });
    rwKey = key.key;
    rw = new TestMcpClient(app, `/v1/mcp/${project.slug}`, key.key);
  });

  afterAll(async () => {
    delete process.env.DATABASE_LOCK_TIMEOUT_MS;
    await cleanDatabase(prisma);
    await app.close();
  });

  /**
   * Holds the world's rename lock in a transaction of its own, as a long
   * batch would, until `release` is called.
   */
  async function holdRenameLock() {
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const holder = prisma.$transaction(
      async (tx) => {
        await lockRenames(tx, projectId);
        locked();
        await released;
      },
      { timeout: 60_000 },
    );
    await isLocked;
    return {
      release: async () => {
        release();
        await holder;
      },
    };
  }

  /** Resolves to the value, or to "timed out" after `ms`. */
  function within<T>(ms: number, work: Promise<T>) {
    return Promise.race([work, sleep(ms).then(() => "timed out" as const)]);
  }

  const tagBatch = (name: string) =>
    rw.call<{ historyEntryId: string }>("batch", {
      operations: [{ tool: "create_tag", args: { name } }],
    });

  it("keeps answering other requests while batches queue for a busy world", async () => {
    const lock = await holdRenameLock();
    const batches = Array.from({ length: 12 }, (_, i) => tagBatch(`tag-${i}`));
    await sleep(300);

    const read = await within(3_000, prisma.project.count());
    await lock.release();
    const results = await Promise.all(batches);

    expect(read).toBe(1);
    expect(results.filter((r) => !r.ok).map((r) => r.text)).toEqual([]);
    expect(new Set(results.map((r) => r.data.historyEntryId)).size).toBe(12);
    expect(
      (
        await prisma.tag.findMany({
          where: { projectId },
          select: { name: true },
          orderBy: { name: "asc" },
        })
      ).map((t) => t.name),
    ).toEqual(Array.from({ length: 12 }, (_, i) => `tag-${i}`).sort());
  });

  it("runs two batches sent at once one after the other, saving both", async () => {
    const append = ledger.appendEntry.bind(ledger);
    vi.spyOn(ledger, "appendEntry").mockImplementationOnce(async (...args) => {
      await sleep(500);
      return append(...args);
    });

    const [first, second] = await Promise.all([
      tagBatch("first"),
      sleep(100).then(() => tagBatch("second")),
    ]);

    expect([first.ok, second.ok]).toEqual([true, true]);
    const entries = await prisma.ledgerEntry.findMany({
      where: { projectId, targetModel: "Tag" },
      orderBy: { sequence: "asc" },
      select: { id: true, operationId: true, batch: true },
    });
    expect(entries).toEqual([
      {
        id: first.data.historyEntryId,
        operationId: first.data.historyEntryId,
        batch: true,
      },
      {
        id: second.data.historyEntryId,
        operationId: second.data.historyEntryId,
        batch: true,
      },
    ]);
  });

  it("runs a rename sent during a batch once the batch commits, rewriting the links it wrote", async () => {
    await rw.call("create_entity", { type: "CHARACTER", name: "Ilsa Vane" });
    const append = ledger.appendEntry.bind(ledger);
    vi.spyOn(ledger, "appendEntry").mockImplementationOnce(async (...args) => {
      await sleep(500);
      return append(...args);
    });

    const batch = rw.call("batch", {
      operations: [
        {
          tool: "create_lore_article",
          args: { title: "Tides", content: "Told by [[Ilsa Vane]]." },
        },
      ],
    });
    await sleep(150);
    const rename = await rw.call("update_entity", {
      entitySlug: "ilsa-vane",
      name: "Ilsa Marrow",
    });

    expect([(await batch).ok, rename.ok]).toEqual([true, true]);
    expect(
      await prisma.loreArticle.findMany({
        where: { projectId },
        select: { content: true },
      }),
    ).toEqual([{ content: "Told by [[Ilsa Marrow]]." }]);
  });

  it("tells a batch to try again when the world stays busy longer than a batch waits", async () => {
    ledger.batchLockWaitMs = 500;
    const lock = await holdRenameLock();
    try {
      const res = await tagBatch("late");

      expect({ ok: res.ok, data: res.data }).toEqual({
        ok: false,
        data: {
          error:
            "Another change to this world is in progress, so the batch couldn't start. Try again in a moment. Nothing was saved.",
        },
      });
    } finally {
      await lock.release();
      ledger.batchLockWaitMs = 10_000;
    }
    expect(await prisma.tag.count({ where: { projectId } })).toBe(0);
  });

  it("tells a rename to try again, over REST and MCP, when a batch holds the world longer than the lock timeout", async () => {
    await rw.call("create_entity", { type: "CHARACTER", name: "Ilsa Vane" });
    const lock = await holdRenameLock();
    try {
      const rest = await request(app.getHttpServer())
        .patch(`/v1/projects/${projectSlug}/entities/ilsa-vane`)
        .set("Authorization", `Bearer ${rwKey}`)
        .send({ name: "Ilsa Marrow" });
      const mcp = await rw.call("update_entity", {
        entitySlug: "ilsa-vane",
        name: "Ilsa Marrow",
      });

      expect({
        rest: [rest.status, rest.body],
        mcp: [mcp.ok, mcp.data],
      }).toEqual({
        rest: [409, { statusCode: 409, message: BUSY }],
        mcp: [false, { error: BUSY }],
      });
    } finally {
      await lock.release();
    }
    expect(
      await prisma.entity.findMany({
        where: { projectId },
        select: { name: true },
      }),
    ).toEqual([{ name: "Ilsa Vane" }]);
  });
});
