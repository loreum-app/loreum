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
import { ReferencesService } from "../references/references.service";
import { lockRenames } from "../audit/record-snapshot";
import { isRetryableConflict } from "../common/database-conflicts";
import { PrismaClientKnownRequestError } from "../../generated/prisma/internal/prismaNamespace";
import type { Prisma } from "../../generated/prisma/client";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const BUSY =
  "Another change to this world is in progress. Try again in a moment.";

/** A rollback Postgres reports when a transaction lost a race for a lock. */
const writeConflict = () =>
  new PrismaClientKnownRequestError(
    "Transaction failed due to a write conflict or a deadlock",
    { code: "P2034", clientVersion: "test" },
  );

/**
 * Renames take the world's rename lock, so they run one at a time; other
 * writes take no world-wide lock. Writes that lock records in different
 * orders can deadlock, as Postgres expects: the transaction that loses is
 * rolled back and the ledger runs it again, so both requests succeed.
 */
describe("Concurrent writes and renames (integration)", () => {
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
    ledger.batchLockWaitMs = 10_000;
    await cleanDatabase(prisma);
    const { user } = await createAuthenticatedUser(prisma, module, {
      email: "mcp-locks@example.com",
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

  const rest = (method: "patch" | "post" | "delete", path: string) =>
    request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Authorization", `Bearer ${rwKey}`);

  /** Locks a record as the ledger does before changing it. */
  const lockRecord = (
    tx: Prisma.TransactionClient,
    model: string,
    id: string,
  ) => {
    const key = `${model}:${projectId}:${id}`;
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  };

  /** Resolves once another session is waiting for a lock. */
  // pg_locks covers the whole server, where other test runs wait too.
  async function someoneWaits() {
    for (let i = 0; i < 200; i++) {
      const [row] = await prisma.$queryRaw<{ waiting: bigint }[]>`
        SELECT count(*) AS waiting FROM pg_locks
        WHERE NOT granted
          AND pid IN (
            SELECT pid FROM pg_stat_activity WHERE datname = current_database())`;
      if ((row?.waiting ?? 0n) > 0n) return;
      await sleep(25);
    }
    throw new Error("No session started waiting for a lock.");
  }

  /** The ledger's log lines about running a unit of work again. */
  function reruns() {
    const warn = vi.spyOn(
      (ledger as unknown as { logger: { warn: (m: string) => void } }).logger,
      "warn",
    );
    return () =>
      warn.mock.calls
        .map(([message]) => String(message))
        .filter((message) => message.includes("attempt"))
        .map((message) => message.replace(/^.*; /, ""));
  }

  /**
   * Holds the next write call open after its writes, just before it
   * commits, so a rename can commit in the meantime.
   */
  function holdNextCallOpen() {
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let reached!: () => void;
    const open = new Promise<void>((r) => (reached = r));
    type Ledger = { assertFitsHistory: (...args: unknown[]) => Promise<void> };
    const check = (ledger as unknown as Ledger).assertFitsHistory.bind(ledger);
    vi.spyOn(
      ledger as unknown as Ledger,
      "assertFitsHistory",
    ).mockImplementationOnce(async (...args) => {
      reached();
      await released;
      return check(...args);
    });
    return { open, release };
  }

  /**
   * Plays a rename's part in a deadlock: `first` takes what the rename holds,
   * then, once the other request waits for it, `then` asks for what the other
   * request holds. Like every ledger transaction it is run again if Postgres
   * picks it to roll back.
   */
  function racingRename(
    first: (tx: Prisma.TransactionClient) => Promise<unknown>,
    then: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ) {
    let holds!: () => void;
    const holding = new Promise<void>((r) => (holds = r));
    let go!: () => void;
    // Times Postgres picked this side to roll back.
    let rolledBack = 0;
    const goOn = new Promise<void>((r) => (go = r));
    const done = (async () => {
      for (let attempt = 1; ; attempt++) {
        try {
          return await prisma.$transaction(
            async (tx) => {
              await first(tx);
              holds();
              await goOn;
              await then(tx);
            },
            { timeout: 20_000 },
          );
        } catch (err) {
          if (attempt >= 3 || !isRetryableConflict(err)) throw err;
          rolledBack += 1;
        }
      }
    })();
    return { holding, go, done, rolledBack: () => rolledBack };
  }

  it("gives an undo two minutes, in which undoing the same change again is told to try again and other edits are saved", async () => {
    const type = await rw.run<{ slug: string }>("create_entity_type", {
      name: "Creatures",
    });
    await rw.run("create_entity", {
      type: "ITEM",
      name: "Gull",
      item: { itemTypeId: type.data.slug },
    });
    await rw.run("create_entity", { type: "CHARACTER", name: "Ilsa" });
    await rest("delete", `/entity-types/${type.data.slug}?entities=delete`);
    const deleted = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId, operation: "DELETE", targetModel: "ItemType" },
    });
    // Holds the undo open once it has written everything.
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let written!: () => void;
    const open = new Promise<void>((r) => (written = r));
    type Ledger = { picturesItHides: (...args: unknown[]) => Promise<unknown> };
    const internals = ledger as unknown as Ledger;
    const check = internals.picturesItHides.bind(ledger);
    vi.spyOn(internals, "picturesItHides").mockImplementationOnce(
      async (...args) => {
        written();
        await released;
        return check(...args);
      },
    );
    const transaction = vi.spyOn(prisma, "$transaction");

    const undo = rest("post", `/history/${deleted.id}/undo`).then((r) => r);
    await open;
    const limits = transaction.mock.calls.map(
      ([, options]) => (options as { timeout?: number } | undefined)?.timeout,
    );
    const edit = await rest("patch", "/entities/ilsa").send({
      summary: "A pilot",
    });
    const rename = await rest("patch", "/entities/ilsa").send({
      name: "Ilse",
    });
    const again = await rest("post", `/history/${deleted.id}/undo`);
    release();

    expect(limits).toContain(120_000);
    expect(edit.status).toBe(200);
    expect(rename.status).toBe(200);
    expect({ status: again.status, message: again.body.message }).toEqual({
      status: 409,
      message: BUSY,
    });
    expect((await undo).status).toBe(200);
    expect(
      await prisma.entity.count({ where: { projectId, name: "Gull" } }),
    ).toBe(1);
  });

  describe("deadlocks with a rename are retried until both requests succeed", () => {
    it("a write call updating two entities, against a rename rewriting them in the other order", async () => {
      const ilsa = await rw.run<{ id: string }>("create_entity", {
        type: "CHARACTER",
        name: "Ilsa",
      });
      const oren = await rw.run<{ id: string }>("create_entity", {
        type: "CHARACTER",
        name: "Oren",
      });
      const rename = racingRename(
        (tx) => lockRecord(tx, "Entity", oren.data.id),
        (tx) => lockRecord(tx, "Entity", ilsa.data.id),
      );
      const attempts = reruns();
      await rename.holding;

      const call = rw.call("entities", {
        update: [
          { entitySlug: "ilsa", summary: "A pilot" },
          { entitySlug: "oren", summary: "A smuggler" },
        ],
      });
      await someoneWaits();
      rename.go();

      await rename.done;
      const res = await call;
      expect(res.ok, res.text).toBe(true);
      // One deadlock, resolved by running one side again: whichever side
      // Postgres rolled back.
      expect(attempts().length + rename.rolledBack()).toBe(1);
      expect(
        await prisma.entity.findMany({
          where: { projectId },
          orderBy: { name: "asc" },
          select: { name: true, summary: true },
        }),
      ).toEqual([
        { name: "Ilsa", summary: "A pilot" },
        { name: "Oren", summary: "A smuggler" },
      ]);
    });

    it("a scene delete, against a rename rewriting a plot point linked to the scene", async () => {
      const { sceneId, pointId } = await sceneWithPlotPoint();
      const rename = racingRename(
        (tx) =>
          tx.$executeRaw`UPDATE plot_points SET title = title WHERE id = ${pointId}`,
        (tx) => lockRecord(tx, "Scene", sceneId),
      );
      const attempts = reruns();
      await rename.holding;

      const del = rest("delete", `/storyboard/scenes/${sceneId}`).then(
        (r) => r,
      );
      await someoneWaits();
      rename.go();

      await rename.done;
      expect((await del).status).toBe(204);
      // One deadlock, resolved by running one side again: whichever side
      // Postgres rolled back.
      expect(attempts().length + rename.rolledBack()).toBe(1);
      expect(await prisma.scene.count({ where: { id: sceneId } })).toBe(0);
    });

    it("a scene edit that sets its location, against a rename of that location", async () => {
      const { sceneId, fortId } = await sceneWithPlotPoint();
      // A rename changes the entity's slug, a key column, which conflicts
      // with the scene's foreign key check; it puts it back before commit.
      const rename = racingRename(
        (tx) =>
          tx.$executeRaw`UPDATE entities SET slug = 'fort-kestrel-renamed' WHERE id = ${fortId}`,
        async (tx) => {
          await lockRecord(tx, "Scene", sceneId);
          await tx.$executeRaw`UPDATE entities SET slug = 'fort-kestrel' WHERE id = ${fortId}`;
        },
      );
      const attempts = reruns();
      await rename.holding;

      const edit = rw.call("story", {
        update_scenes: [{ sceneId, locationSlug: "fort-kestrel" }],
      });
      await someoneWaits();
      rename.go();

      await rename.done;
      const res = await edit;
      expect(res.ok, res.text).toBe(true);
      // One deadlock, resolved by running one side again: whichever side
      // Postgres rolled back.
      expect(attempts().length + rename.rolledBack()).toBe(1);
      expect(
        await prisma.scene.findUniqueOrThrow({
          where: { id: sceneId },
          select: { locationId: true },
        }),
      ).toEqual({ locationId: fortId });
    });

    it("undoing an era's delete, against a rename of one of its events", async () => {
      await rw.run("create_era", {
        name: "Dawn",
        startDate: 100,
        endDate: 200,
      });
      const event = await rw.run<{ id: string }>("create_timeline_event", {
        name: "Founding",
        date: "150",
        eraSlug: "dawn",
      });
      const deleted = await rw.call<{ historyEntryId: string }>("delete", {
        items: [{ kind: "era", slug: "dawn" }],
      });
      const era = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, operation: "DELETE", targetModel: "Era" },
        select: { targetId: true },
      });
      const rename = racingRename(
        (tx) =>
          tx.$executeRaw`UPDATE timeline_events SET name = name WHERE id = ${event.data.id}`,
        (tx) => lockRecord(tx, "Era", era.targetId),
      );
      const attempts = reruns();
      await rename.holding;

      const undo = rw.call("undo_change", {
        entryId: deleted.data.historyEntryId,
      });
      await someoneWaits();
      rename.go();

      await rename.done;
      const res = await undo;
      expect(res.ok, res.text).toBe(true);
      // One deadlock, resolved by running one side again: whichever side
      // Postgres rolled back.
      expect(attempts().length + rename.rolledBack()).toBe(1);
      expect(
        await prisma.timelineEvent.findUniqueOrThrow({
          where: { id: event.data.id },
          select: { era: { select: { slug: true } } },
        }),
      ).toEqual({ era: { slug: "dawn" } });
    });

    async function sceneWithPlotPoint() {
      const fort = await rw.run<{ id: string }>("create_entity", {
        type: "LOCATION",
        name: "Fort Kestrel",
      });
      await rw.run("create_work", { title: "The Ebbing Crown" });
      const chapter = await rw.run<{ id: string }>("create_chapter", {
        workSlug: "the-ebbing-crown",
        title: "Salt and Smoke",
      });
      const scene = await rw.run<{ id: string }>("create_scene", {
        chapterId: chapter.data.id,
        title: "Arrival",
      });
      await rw.run("create_plotline", { name: "The Watch" });
      const point = await rw.run<{ id: string }>("create_plot_point", {
        plotlineSlug: "the-watch",
        title: "Iselde arrives",
        sceneId: scene.data.id,
      });
      return {
        sceneId: scene.data.id,
        pointId: point.data.id,
        fortId: fort.data.id,
      };
    }
  });

  it("lets two write calls that rename nothing run at once", async () => {
    const append = ledger.appendEntry.bind(ledger);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    vi.spyOn(ledger, "appendEntry").mockImplementationOnce(async (...args) => {
      await held;
      return append(...args);
    });

    const slow = rw.call("tags", { create: [{ name: "slow" }] });
    await sleep(200);
    const fast = await rw.call("tags", { create: [{ name: "fast" }] });
    release();

    expect([fast.ok, (await slow).ok]).toEqual([true, true]);
  });

  it("doesn't make a web rename wait for a long write call that renames nothing", async () => {
    await rw.run("create_entity", { type: "CHARACTER", name: "Ilsa" });
    const append = ledger.appendEntry.bind(ledger);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    vi.spyOn(ledger, "appendEntry").mockImplementationOnce(async (...args) => {
      await held;
      return append(...args);
    });

    const long = rw.call("tags", { create: [{ name: "slow" }] });
    await sleep(200);
    const renamed = await rest("patch", "/entities/ilsa").send({
      name: "Ilsa Marrow",
    });
    release();

    expect(renamed.status).toBe(200);
    expect((await long).ok).toBe(true);
  });

  it("runs two renames sent at once one after the other, saving both", async () => {
    await rw.run("create_entity", { type: "CHARACTER", name: "Ilsa" });
    await rw.run("create_entity", { type: "CHARACTER", name: "Oren" });
    const append = ledger.appendEntry.bind(ledger);
    vi.spyOn(ledger, "appendEntry").mockImplementationOnce(async (...args) => {
      await sleep(500);
      return append(...args);
    });

    const [first, second] = await Promise.all([
      rw.call("entities", {
        update: [{ entitySlug: "ilsa", name: "Ilsa Vane" }],
      }),
      sleep(100).then(() =>
        rw.call("entities", {
          update: [{ entitySlug: "oren", name: "Oren Tal" }],
        }),
      ),
    ]);

    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(
      (
        await prisma.entity.findMany({
          where: { projectId },
          orderBy: { name: "asc" },
          select: { name: true },
        })
      ).map((e) => e.name),
    ).toEqual(["Ilsa Vane", "Oren Tal"]);
  });

  it("tells a rename call to try again when another rename holds the world longer than it waits", async () => {
    await rw.run("create_entity", { type: "CHARACTER", name: "Ilsa" });
    ledger.batchLockWaitMs = 500;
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
    try {
      const res = await rw.call("entities", {
        update: [{ entitySlug: "ilsa", name: "Ilsa Marrow" }],
      });

      expect({ ok: res.ok, data: res.data }).toEqual({
        ok: false,
        data: {
          error:
            "entities failed, so nothing was saved: another change to this world is in progress, so these changes couldn't start; try again in a moment",
        },
      });
    } finally {
      release();
      await holder;
    }
    expect(
      await prisma.entity.findMany({
        where: { projectId },
        select: { name: true },
      }),
    ).toEqual([{ name: "Ilsa" }]);
  });

  describe("a rename that commits while a write is open", () => {
    // Links resolve by name when they are read, so a new link to the old
    // name is unresolved, as if the rename had come first, and the report
    // says so. The rename doesn't wait for the write and doesn't rewrite
    // text it couldn't see yet.
    it("leaves a link a write call adds to the old name unresolved, and reports it", async () => {
      await rw.run("create_entity", { type: "CHARACTER", name: "Ilsa Vane" });
      const open = holdNextCallOpen();

      const call = rw.call<{
        results: {
          create_articles: {
            content: string;
            references?: { unresolved: { target: string }[] };
          }[];
        };
      }>("lore", {
        create_articles: [
          { title: "Tides", content: "Told by [[Ilsa Vane]]." },
        ],
      });
      await open.open;
      const renamed = await rest("patch", "/entities/ilsa-vane").send({
        name: "Ilsa Marrow",
      });
      open.release();
      const res = await call;

      expect(renamed.status).toBe(200);
      expect(res.ok, res.text).toBe(true);
      const article = res.data.results.create_articles[0]!;
      expect([
        article.content,
        article.references?.unresolved.map((r) => r.target),
      ]).toEqual(["Told by [[Ilsa Vane]].", ["Ilsa Vane"]]);
    });

    it("builds the write's references report after the write commits, so a rename committed before then shows", async () => {
      await rw.run("create_entity", { type: "CHARACTER", name: "Ilsa Vane" });
      const events: string[] = [];
      const references = module.get(ReferencesService);
      const report = references.reportForSource.bind(references);
      vi.spyOn(references, "reportForSource").mockImplementation(
        async (...args) => {
          events.push("report built");
          return report(...args);
        },
      );
      const open = holdNextCallOpen();

      // The write has made every change and waits, uncommitted.
      const call = rw.call<{
        results: {
          create_articles: {
            references?: { unresolved: { target: string }[] };
          }[];
        };
      }>("lore", {
        create_articles: [
          { title: "Tides", content: "Told by [[Ilsa Vane]]." },
        ],
      });
      await open.open;
      events.push("write held before commit");
      // The rename commits while the write is still open.
      const renamed = await rest("patch", "/entities/ilsa-vane").send({
        name: "Ilsa Marrow",
      });
      events.push("rename committed");
      open.release();
      const res = await call;

      expect(renamed.status).toBe(200);
      expect(events).toEqual([
        "write held before commit",
        "rename committed",
        "report built",
      ]);
      expect(
        res.data.results.create_articles[0]!.references?.unresolved.map(
          (r) => r.target,
        ),
      ).toEqual(["Ilsa Vane"]);
    });
  });

  it("tells a web rename to try again as soon as the lock timeout passes, without retrying", async () => {
    await rw.run("create_entity", { type: "CHARACTER", name: "Ilsa Vane" });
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
    const attempts = reruns();
    const started = Date.now();
    try {
      const res = await rest("patch", "/entities/ilsa-vane").send({
        name: "Ilsa Marrow",
      });

      expect([res.status, res.body]).toEqual([
        409,
        { statusCode: 409, message: BUSY },
      ]);
      // One 2-second lock timeout, not one per attempt.
      expect(Date.now() - started).toBeLessThan(4_000);
      expect(attempts()).toEqual([]);
    } finally {
      release();
      await holder;
    }
  });

  describe("retries", () => {
    it("gives up after three attempts and tells an MCP client to try again, saving nothing", async () => {
      const append = vi
        .spyOn(ledger, "appendEntry")
        .mockRejectedValue(writeConflict());

      const res = await rw.call("tags", { create: [{ name: "pilot" }] });

      expect({ ok: res.ok, data: res.data }).toEqual({
        ok: false,
        data: { error: `tags failed, so nothing was saved: ${BUSY}` },
      });
      expect(append).toHaveBeenCalledTimes(3);
      expect(await prisma.tag.count({ where: { projectId } })).toBe(0);
    });

    it("gives up after three attempts and answers a web write with 409 and the try-again message", async () => {
      const append = vi
        .spyOn(ledger, "appendEntry")
        .mockRejectedValue(writeConflict());

      const res = await rest("post", "/tags").send({ name: "pilot" });

      expect([res.status, res.body]).toEqual([
        409,
        { statusCode: 409, message: BUSY },
      ]);
      expect(append).toHaveBeenCalledTimes(3);
      expect(await prisma.tag.count({ where: { projectId } })).toBe(0);
    });

    it("records a retried call as exactly one history group", async () => {
      const append = ledger.appendEntry.bind(ledger);
      vi.spyOn(ledger, "appendEntry")
        .mockRejectedValueOnce(writeConflict())
        .mockImplementation(append);

      const res = await rw.call<{ historyEntryId: string }>("tags", {
        create: [{ name: "pilot" }, { name: "smuggler" }],
      });

      expect(res.ok, res.text).toBe(true);
      expect(
        await prisma.ledgerEntry.findMany({
          where: { projectId, targetModel: "Tag" },
          orderBy: { sequence: "asc" },
          select: { operationId: true, batch: true },
        }),
      ).toEqual([
        { operationId: res.data.historyEntryId, batch: true },
        { operationId: res.data.historyEntryId, batch: false },
      ]);
      expect(await prisma.tag.count({ where: { projectId } })).toBe(2);
    });
  });
});
