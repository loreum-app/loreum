import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { WORLD_BUSY_MESSAGE, WorldBusy } from "../common/database-conflicts";
import { PrismaService } from "../prisma/prisma.service";
import { heldTransaction, sessionsWait } from "../test/held-transaction";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { AuditLedgerService, WORLD_WAIT_MS } from "./audit-ledger.service";
import {
  lockRecord,
  lockWorld,
  lockWorldForRestore,
  shareWorld,
} from "./record-snapshot";
import { setPause } from "../test/restores";
import { WORLD_PAUSED_MESSAGE } from "./world-pause";

const MINUTE = 60_000;

/** What a change waits for when another holds its whole world. */
describe("The lock on a world (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let ledger: AuditLedgerService;
  let world: QuestWorld;
  let mira: { id: string; slug: string };
  let kael: { id: string; slug: string };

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
    mira = await world.entity("CHARACTER", "Mira");
    kael = await world.entity("CHARACTER", "Kael");
  });

  /** Holds a world alone, as a change to very many records does. */
  const holdWorld = (projectId: string) =>
    heldTransaction(prisma, (tx) => lockWorld(tx, projectId));

  /** The advisory locks that sessions hold, or wait for, on a key. */
  const locksOn = (key: string) =>
    prisma.$queryRaw<{ mode: string; granted: boolean }[]>`
      SELECT mode, granted FROM pg_locks
      WHERE locktype = 'advisory' AND objsubid = 1
        AND database = (
          SELECT oid FROM pg_database WHERE datname = current_database())
        AND (classid::bigint << 32 | objid::bigint) = hashtext(${key})::bigint
      ORDER BY granted DESC`;

  const save = async () => {
    const saved = await world.call("patch", "/entities/mira", {
      summary: "A pilot",
    });
    return saved.status;
  };

  const rewrite = (slug: string, summary: string) =>
    world.call("patch", `/entities/${slug}`, { summary });

  const summaryOf = async (id: string) =>
    (await prisma.entity.findUniqueOrThrow({ where: { id } })).summary;

  /** A save of Mira that has written and recorded, and not committed. */
  const heldSave = () =>
    heldChange(async (tx, writer) => {
      const before = await writer.capture(
        world.projectId,
        "Entity",
        mira.id,
        "update",
      );
      await tx.entity.update({
        where: { id: mira.id },
        data: { summary: "Dives." },
      });
      await writer.record({
        projectId: world.projectId,
        operation: "UPDATE",
        model: "Entity",
        targetId: mira.id,
        before,
      });
    });

  const heldCreation = () =>
    heldChange(async (tx, writer) => {
      const tag = await tx.tag.create({
        data: { projectId: world.projectId, name: "Harbour folk" },
      });
      await writer.record({
        projectId: world.projectId,
        operation: "CREATE",
        model: "Tag",
        targetId: tag.id,
      });
    });

  async function heldChange(
    work: Parameters<AuditLedgerService["transact"]>[1],
  ) {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let worked!: () => void;
    const ready = new Promise<void>((resolve) => (worked = resolve));
    const done = ledger.transact(
      { type: "user", id: world.owner.userId },
      async (tx, writer) => {
        await work(tx, writer);
        worked();
        await released;
      },
    );
    await Promise.race([ready, done]);
    return {
      commit: async () => {
        release();
        await done;
      },
    };
  }

  /** Takes the world like a restore, and says when it has it. */
  function takeWorld() {
    const state = { held: false };
    const done = prisma.$transaction(
      async (tx) => {
        await lockWorldForRestore(tx, world.projectId);
        state.held = true;
      },
      { timeout: 20_000 },
    );
    return { state, done };
  }

  it("makes the save of one record wait for a change that holds the world", async () => {
    const change = await holdWorld(world.projectId);
    let answered = false;
    const saving = save().then((status) => {
      answered = true;
      return status;
    });

    await sleep(500);
    expect(answered).toBe(false);
    await change.commit();

    expect(await saving).toBe(200);
  });

  it("turns a lock on a record away at once while its world is held, holding nothing", async () => {
    const ref = {
      projectId: world.projectId,
      model: "Entity",
      targetId: "mira",
    } as const;
    const record = `Entity:${ref.projectId}:mira`;
    const change = await holdWorld(world.projectId);

    await prisma.$transaction(async (tx) => {
      await expect(lockRecord(tx, ref)).rejects.toThrow(WorldBusy);
      expect(await locksOn(`world:${ref.projectId}`)).toEqual([
        { mode: "ExclusiveLock", granted: true },
      ]);
      expect(await locksOn(record)).toEqual([]);
    });

    await change.commit();
    const locked = await heldTransaction(prisma, (tx) => lockRecord(tx, ref));
    expect(await locksOn(record)).toEqual([
      { mode: "ExclusiveLock", granted: true },
    ]);
    await locked.commit();
  });

  it("lets a save go on while another record of its world, or another world, is held", async () => {
    const otherRecord = await heldTransaction(prisma, (tx) =>
      lockRecord(tx, {
        projectId: world.projectId,
        model: "Entity",
        targetId: "another",
      }),
    );
    const otherWorld = await holdWorld("another");

    expect(await save()).toBe(200);

    await otherRecord.commit();
    await otherWorld.commit();
  });

  it("lets saves of different records and creations go on while another save is under way", async () => {
    const save = await heldSave();

    await rewrite(kael.slug, "Sails.").expect(200);
    await world.entity("CHARACTER", "Vela");

    await save.commit();
    expect([await summaryOf(mira.id), await summaryOf(kael.id)]).toEqual([
      "Dives.",
      "Sails.",
    ]);
  });

  it.each([
    ["a save", heldSave],
    ["a creation", heldCreation],
  ])(
    "waits for %s under way before a restore holds the world",
    async (_, held) => {
      const change = await held();
      const restore = takeWorld();
      await sessionsWait(prisma);
      expect(restore.state.held).toBe(false);

      await change.commit();
      await restore.done;

      expect(restore.state.held).toBe(true);
    },
  );

  it("makes a creation wait for a change that holds the world, and saves it once", async () => {
    const holder = await heldTransaction(prisma, (tx) =>
      lockWorldForRestore(tx, world.projectId),
    );
    const creation = world
      .call("post", "/entities", { type: "CHARACTER", name: "Vela" })
      .then((res) => res.status);
    const meanwhile = await Promise.race([creation, sleep(500, "no answer")]);

    await holder.commit();

    expect(meanwhile).toBe("no answer");
    expect(await creation).toBe(201);
    expect(await prisma.entity.count({ where: { name: "Vela" } })).toBe(1);
  });

  it("refuses a creation when a change holds the world longer than it waits, and saves nothing", async () => {
    const holder = await heldTransaction(prisma, (tx) =>
      lockWorldForRestore(tx, world.projectId),
    );
    ledger.worldWaitMs = 300;
    try {
      const refused = await world.call("post", "/entities", {
        type: "CHARACTER",
        name: "Vela",
      });

      expect([refused.status, refused.body.message]).toEqual([
        409,
        WORLD_BUSY_MESSAGE,
      ]);
      expect(await prisma.entity.count({ where: { name: "Vela" } })).toBe(0);
    } finally {
      ledger.worldWaitMs = WORLD_WAIT_MS;
      await holder.commit();
    }
  });

  it("lets the change that holds the world create a record while another change waits for the world", async () => {
    let next!: Promise<unknown>;
    ledger.worldWaitMs = 0;
    try {
      const creation = await heldChange(async (tx, writer) => {
        await lockWorld(tx, world.projectId);
        next = prisma.$transaction((other) =>
          lockWorld(other, world.projectId),
        );
        await sessionsWait(prisma);
        const tag = await tx.tag.create({
          data: { projectId: world.projectId, name: "Harbour folk" },
        });
        await writer.record({
          projectId: world.projectId,
          operation: "CREATE",
          model: "Tag",
          targetId: tag.id,
        });
      });
      await creation.commit();
    } finally {
      ledger.worldWaitMs = WORLD_WAIT_MS;
      await next;
    }

    expect(await prisma.tag.findMany({ select: { name: true } })).toEqual([
      { name: "Harbour folk" },
    ]);
  });

  it("doesn't make another world wait", async () => {
    const holder = await heldTransaction(prisma, (tx) =>
      lockWorldForRestore(tx, world.projectId),
    );

    await prisma.$transaction((tx) => shareWorld(tx, "another-world"));

    await holder.commit();
  });

  it("refuses a change to a tree at once while a restore has written the tree", async () => {
    const tree = { type: null, link: null };
    await world
      .call("put", "/relationships/tree/places", {
        ...tree,
        moved: [{ entityId: mira.id, forward: 0, side: 0 }],
        others: [],
      })
      .expect(200);
    await setPause(prisma, world.projectId, new Date(Date.now() + 5 * MINUTE));
    const restore = await heldTransaction(prisma, async (tx) => {
      await lockWorldForRestore(tx, world.projectId);
      await tx.treeLayout.updateMany({ data: { direction: "up" } });
    });

    const changes = Promise.all([
      world.call("put", "/relationships/tree/places", {
        ...tree,
        moved: [{ entityId: kael.id, forward: 0, side: 200 }],
        others: [],
      }),
      world.call("put", "/relationships/tree/direction", {
        ...tree,
        direction: "down",
      }),
      world.call("post", "/relationships/tree/levels", {
        ...tree,
        level: 5,
        forward: 100,
        others: [],
      }),
    ]).then((all) => all.map(({ status, body }) => [status, body.message]));
    const meanwhile = await Promise.race([changes, sleep(3000, "no answer")]);
    await restore.commit();
    await changes;

    expect(meanwhile).toEqual([1, 2, 3].map(() => [409, WORLD_PAUSED_MESSAGE]));
    expect(await prisma.treeLevel.count()).toBe(0);
  });

  it("gives the transaction its own lock timeout back", async () => {
    const [before, after] = await prisma.$transaction(async (tx) => {
      const timeout = async () =>
        (
          await tx.$queryRaw<{ timeout: string }[]>`
            SELECT current_setting('lock_timeout') AS timeout`
        )[0]!.timeout;
      const first = await timeout();
      await lockWorldForRestore(tx, world.projectId);
      return [first, await timeout()];
    });

    expect(after).toBe(before);
  });

  it("refuses every change while the world is paused, and takes them again after", async () => {
    await rewrite(mira.slug, "Dives.").expect(200);
    const { id: saved } = await prisma.ledgerEntry.findFirstOrThrow({
      orderBy: { sequence: "desc" },
    });
    const entries = await prisma.ledgerEntry.count();
    await setPause(prisma, world.projectId, new Date(Date.now() + 5 * MINUTE));

    const refused = [
      await rewrite(mira.slug, "Sails."),
      await world.call("post", "/entities", {
        type: "CHARACTER",
        name: "Vela",
      }),
      await world.call("delete", `/entities/${kael.slug}`),
      await world.call("post", `/history/${saved}/undo`),
      await world.call("patch", "", { usePronouns: true }),
    ];

    expect(
      refused.map((res) => [res.status, res.body.message as string]),
    ).toEqual(refused.map(() => [409, WORLD_PAUSED_MESSAGE]));
    expect(await prisma.ledgerEntry.count()).toBe(entries);
    await world.call("get", `/entities/${mira.slug}`).expect(200);

    await setPause(prisma, world.projectId, null);
    await rewrite(mira.slug, "Sails.").expect(200);
  });

  it("takes changes again when a pause runs out", async () => {
    await setPause(prisma, world.projectId, new Date(Date.now() - 1000));

    await rewrite(mira.slug, "Sails.").expect(200);
  });

  it("refuses a save that waited for a restore which still pauses the world", async () => {
    const holder = await heldTransaction(prisma, (tx) =>
      lockWorldForRestore(tx, world.projectId),
    );
    const creation = world
      .call("post", "/entities", { type: "CHARACTER", name: "Vela" })
      .then((res) => [res.status, res.body.message as string]);
    // Long enough that it finds the world held at least once.
    await sleep(500);
    await setPause(prisma, world.projectId, new Date(Date.now() + MINUTE));

    await holder.commit();

    expect(await creation).toEqual([409, WORLD_PAUSED_MESSAGE]);
  });
});
