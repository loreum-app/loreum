import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  allowIncompleteEntries,
  differences,
  placeOf,
  type StoredWorld,
  takeBack,
  takeHistoryProblems,
  checkHistoryCoverage,
} from "../test/history-coverage";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { UNRECORDED_TABLES } from "../test/unrecorded-tables";
import { AuditLedgerService } from "./audit-ledger.service";
import { hasAllRows, reversedRows } from "./history-rows";
import { recordedTables } from "./record-snapshot";

/*
 * That history entries hold every row that changed, so a world's state at an
 * earlier moment can be worked out from them. The other specs check this too,
 * for each transaction they make (see test/history-coverage.ts).
 */
describe("What history entries hold (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let ledger: AuditLedgerService;
  let world: QuestWorld;

  beforeAll(async () => {
    process.env.QUESTS_ENABLED = "true";
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    ledger = module.get(AuditLedgerService);
  });

  afterAll(async () => {
    delete process.env.QUESTS_ENABLED;
    delete process.env.COLLABORATION_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
  });

  afterEach(() => {
    delete process.env.BILLING_ENABLED;
  });

  const save = async (
    method: "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
  ) => {
    const res = await world.call(method, path, body);
    if (res.status >= 300)
      throw new Error(`${path}: ${res.status} ${res.text}`);
    return res;
  };

  const entriesOf = (targetId?: string) =>
    prisma.ledgerEntry.findMany({
      where: { projectId: world.projectId, ...(targetId && { targetId }) },
      orderBy: { sequence: "desc" },
      omit: {
        sequence: false,
        xactId: false,
        rowsXactId: false,
        rowsVersion: false,
        replacedRows: false,
      },
    });

  /** Undoes the newest change, with everything it changed. */
  const undoLast = async () => {
    const [newest] = await entriesOf();
    return save("post", `/history/${newest!.operationId ?? newest!.id}/undo`);
  };

  const completeFrom = async () =>
    (
      await prisma.project.findUniqueOrThrow({
        where: { id: world.projectId },
        select: { historyCompleteFrom: true },
      })
    ).historyCompleteFrom;

  /** Every recorded row, as the triggers see it. */
  async function storedWorld(): Promise<StoredWorld> {
    const stored: StoredWorld = new Map();
    for (const { name, key } of recordedTables()) {
      const rows = await prisma.$queryRawUnsafe<
        { row: Record<string, unknown> }[]
      >(`SELECT to_jsonb(t) AS row FROM "${name}" t`);
      for (const { row } of rows) stored.set(placeOf(name, key, row), row);
    }
    return stored;
  }

  /** One automatic save of an article's text. */
  const autosave = (articleId: string, content: string) =>
    ledger.transact(
      { type: "user", id: world.owner.userId },
      async (tx, writer) => {
        const before = await writer.capture(
          world.projectId,
          "LoreArticle",
          articleId,
          "update",
        );
        await tx.loreArticle.update({
          where: { id: articleId },
          data: { content },
        });
        await writer.record({
          projectId: world.projectId,
          operation: "UPDATE",
          model: "LoreArticle",
          targetId: articleId,
          before,
          sitting: { contributorUserIds: [] },
        });
      },
    );

  it("names every table of the database as recorded or not", async () => {
    const tables = await prisma.$queryRaw<{ name: string }[]>`
      SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`;

    expect(
      [
        ...recordedTables().map(({ name }) => name),
        ...Object.keys(UNRECORDED_TABLES),
      ].sort(),
    ).toEqual(tables.map(({ name }) => name).sort());
  });

  it("holds the rows of a series of changes, deletes, and undos, so each earlier state can be worked out", async () => {
    const states: { state: StoredWorld; newest: bigint }[] = [];
    const note = async () => {
      const [entry] = await entriesOf();
      states.push({ state: await storedWorld(), newest: entry!.sequence });
    };
    const step = async (change: () => Promise<unknown>) => {
      await change();
      await note();
    };
    await note();

    const flood = await save("post", "/timeline", {
      name: "Flood",
      date: "1200-04-02",
    });
    const tag = await save("post", "/tags", { name: "Harbour folk" });
    await note();
    const mira = await world.entity("CHARACTER", "Mira", {
      names: [
        { name: "The Diver", start: { eventId: flood.body.id }, secret: true },
      ],
      statuses: [{ status: "Drowned", eventId: flood.body.id }],
    });
    const kael = await world.entity("CHARACTER", "Kael");
    await note();
    let tides = "";
    await step(async () => {
      const res = await save("post", "/lore", {
        title: "Tides",
        content: "[[Mira]] knows the tide.",
        entitySlugs: [mira.slug],
      });
      tides = res.body.id;
    });
    await step(() =>
      save("post", "/relationships", {
        sourceEntitySlug: mira.slug,
        targetEntitySlug: kael.slug,
        label: "sister",
        targetLabel: "brother",
        start: { eventId: flood.body.id },
      }),
    );
    await step(() =>
      save("patch", `/entities/${mira.slug}`, { tags: [tag.body.name] }),
    );
    await step(() =>
      save("patch", `/entities/${mira.slug}`, { name: "Mirabel" }),
    );
    await step(undoLast);
    await step(() => save("delete", `/timeline/${flood.body.id}`));
    await step(undoLast);
    // Two transactions extend one entry.
    await autosave(tides, "[[Mira]] knows the tide well.");
    await step(() => autosave(tides, "[[Mira]] knows every tide."));
    await step(() => save("delete", `/entities/${mira.slug}`));
    await step(undoLast);
    await step(() =>
      save("delete", `/tags/${encodeURIComponent(tag.body.name)}`),
    );

    const entries = await entriesOf();
    for (const [index, earlier] of states.entries()) {
      const state = new Map(states.at(-1)!.state);
      for (const entry of entries) {
        if (entry.sequence > earlier.newest) {
          takeBack(state, reversedRows(entry)!, recordedTables());
        }
      }
      expect(differences(earlier.state, state), `state ${index}`).toEqual([]);
    }
  }, 60_000);

  it("notices a request that changes a recorded row without an entry", async () => {
    const mira = await world.entity("CHARACTER", "Mira");
    await checkHistoryCoverage();
    expect(takeHistoryProblems()).toEqual([]);

    // As a request would that forgot its entry.
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('history_check.request', 'PATCH /x', true)`;
      await tx.entity.update({ where: { id: mira.id }, data: { summary: "" } });
      await tx.entity.update({
        where: { id: mira.id },
        data: { summary: "Dives." },
      });
    });
    await checkHistoryCoverage();

    expect(takeHistoryProblems()).toEqual([
      `PATCH /x changed entities ${mira.id} without a history entry.`,
    ]);
  });

  it("notices a row that an entry's transaction changed and the entry doesn't hold", async () => {
    const mira = await world.entity("CHARACTER", "Mira");
    const kael = await world.entity("CHARACTER", "Kael");
    await checkHistoryCoverage();

    await ledger.transact(
      { type: "user", id: world.owner.userId },
      async (tx, writer) => {
        const before = await writer.capture(
          world.projectId,
          "Entity",
          mira.id,
          "update",
        );
        await tx.entity.updateMany({ data: { summary: "Dives." } });
        await writer.record({
          projectId: world.projectId,
          operation: "UPDATE",
          model: "Entity",
          targetId: mira.id,
          before,
        });
      },
    );
    await checkHistoryCoverage();

    const problems = takeHistoryProblems();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`gives another entities ${kael.id}`);
  });

  describe("while a release without the new columns also runs", () => {
    it("doesn't take that release's entries for complete ones", async () => {
      allowIncompleteEntries();
      const entry = await prisma.ledgerEntry.create({
        data: {
          projectId: world.projectId,
          operation: "UPDATE",
          targetModel: "Entity",
          targetId: "mira",
          actorType: "user",
          actorId: world.owner.userId,
        },
        omit: { rowsVersion: false, rowsXactId: false, xactId: false },
      });

      expect(hasAllRows(entry)).toBe(false);
    });

    it("doesn't take a sitting for complete once that release extended it", async () => {
      allowIncompleteEntries();
      const { body } = await save("post", "/lore", {
        title: "Tides",
        content: "The tide comes in.",
      });
      await autosave(body.id, "The tide comes in fast.");
      const [first] = await entriesOf(body.id);
      expect(hasAllRows(first!)).toBe(true);

      // That release moves the entry to its transaction and leaves the rest.
      await prisma.$executeRaw`
        UPDATE "ledger_entries" SET "xactId" = pg_current_xact_id()::text::bigint
         WHERE "id" = ${first!.id}`;
      const [extended] = await entriesOf(body.id);
      expect(hasAllRows(extended!)).toBe(false);

      await autosave(body.id, "The tide comes in faster.");
      const [again] = await entriesOf(body.id);
      expect(again!.id).toBe(first!.id);
      expect(hasAllRows(again!)).toBe(false);
    });
  });

  describe("when rows change without an entry, or entries go", () => {
    it("keeps the history whole through ordinary changes", async () => {
      const mira = await world.entity("CHARACTER", "Mira");
      await save("patch", `/entities/${mira.slug}`, { name: "Mirabel" });
      await undoLast();

      expect(await completeFrom()).toBeNull();
    });

    it("says from when it is complete after a write that records none", async () => {
      const mira = await world.entity("CHARACTER", "Mira");
      const [newest] = await entriesOf();

      await ledger.transact(undefined, async (tx, writer) => {
        await tx.entity.update({
          where: { id: mira.id },
          data: { summary: "Dives." },
        });
        await writer.record({
          projectId: world.projectId,
          operation: "UPDATE",
          model: "Entity",
          targetId: mira.id,
          before: null,
        });
      });

      expect(await completeFrom()).toBe(newest!.sequence);
    });

    /** Ages every entry, and adds later ones. Free keeps the newest 100. */
    async function addAfterYears(count: number, targetId: string) {
      await prisma.ledgerEntry.updateMany({
        data: { createdAt: new Date("2020-01-01") },
      });
      await prisma.ledgerEntry.createMany({
        data: Array.from({ length: count }, () => ({
          projectId: world.projectId,
          operation: "UPDATE" as const,
          targetModel: "Entity",
          targetId,
          actorType: "user",
          actorId: world.owner.userId,
        })),
      });
      process.env.BILLING_ENABLED = "true";
    }

    it("says from when it is complete after the plan's limit removed entries", async () => {
      const mira = await world.entity("CHARACTER", "Mira");
      const old = await entriesOf();
      await addAfterYears(100, mira.id);

      expect(await ledger.pruneForProject(world.projectId)).toBe(old.length);

      expect(await completeFrom()).toBe(old[0]!.sequence);
    });

    it("says so about an entry of an earlier release that ran again, whose place among the others goes with them", async () => {
      const mira = await world.entity("CHARACTER", "Mira");
      await save("patch", `/entities/${mira.slug}`, { summary: "Dives." });
      const [ofEarlier, ...old] = await entriesOf();
      await prisma.ledgerEntry.update({
        where: { id: ofEarlier!.id },
        data: { rowsVersion: 1 },
      });
      await addAfterYears(99, mira.id);

      expect(await ledger.pruneForProject(world.projectId)).toBe(old.length);

      expect(await completeFrom()).toBe(ofEarlier!.sequence);
    });

    it("leaves the first entries of an earlier release out of that", async () => {
      const mira = await world.entity("CHARACTER", "Mira");
      await save("patch", `/entities/${mira.slug}`, { summary: "Dives." });
      const [, ...old] = await entriesOf();
      await prisma.ledgerEntry.updateMany({ data: { rowsVersion: 1 } });
      await addAfterYears(99, mira.id);

      expect(await ledger.pruneForProject(world.projectId)).toBe(old.length);

      expect(await completeFrom()).toBe(old[0]!.sequence);
    });
  });

  it("shows nobody the rows it holds for a restore", async () => {
    const vela = await world.join("PLAYER", "Vela");
    const mira = await world.entity("CHARACTER", "Mira");
    await save("patch", `/entities/${mira.slug}`, { name: "Mirabel" });
    const undone = await undoLast();
    const [entry] = await entriesOf(mira.id);
    expect(entry!.replacedRows).not.toBeNull();

    const answers = [undone];
    for (const path of [
      "",
      "/history",
      `/history?targetModel=Entity&targetId=${mira.id}`,
      `/history/${entry!.id}`,
      "/export",
    ]) {
      answers.push(await world.call("get", path));
      answers.push(await world.as(vela, "get", path));
    }

    const hidden =
      /replacedRows|rowsVersion|rowsXactId|restoreId|historyCompleteFrom|restoringUntil/;
    for (const answer of answers) {
      const text = answer.text ?? JSON.stringify(answer.body);
      expect(text).not.toMatch(hidden);
    }
  });
});
