import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { HistoryEntry, RestoreReach } from "@loreum/types";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { allowIncompleteEntries } from "../test/history-coverage";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { latestChange, restoresOf } from "../test/restores";

const DAY = 24 * 60 * 60 * 1000;

describe("How far back a world can be restored (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  const { restoreBefore } = restoresOf((...request) => world.call(...request));

  beforeAll(async () => {
    vi.stubEnv("WORLD_RESTORE_ENABLED", "true");
    vi.stubEnv("COLLABORATION_ENABLED", "true");
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    allowIncompleteEntries();
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
  });

  afterEach(() => {
    vi.stubEnv("BILLING_ENABLED", "false");
  });

  /** Makes a character and returns the entry that did. */
  const character = async (name: string) => {
    await world.entity("CHARACTER", name);
    return latestChange(prisma, world.projectId);
  };
  const reach = async (): Promise<RestoreReach> =>
    (await world.call("get", "/restore/reach").expect(200)).body;
  /** The entries of the list that offer a restore, newest first. */
  const offered = async () => {
    const { body } = await world.call("get", "/history?limit=200").expect(200);
    return (body.entries as HistoryEntry[])
      .filter(({ canRestoreBefore }) => canRestoreBefore)
      .map(({ id }) => id);
  };
  const createdAt = async (id: string) =>
    (await prisma.ledgerEntry.findUniqueOrThrow({ where: { id } })).createdAt;

  it("starts after the newest entry that an earlier release recorded", async () => {
    await character("Mira");
    const old = await character("Kael");
    const [ilse, orrin] = [await character("Ilse"), await character("Orrin")];
    await prisma.ledgerEntry.update({
      where: { id: old },
      data: { rowsVersion: null },
    });

    expect(await offered()).toEqual([orrin, ilse]);
    expect(await reach()).toMatchObject({
      since: (await createdAt(old)).toISOString(),
      limitedBy: "incomplete",
    });
  });

  it("starts after a sitting that an earlier release went on with", async () => {
    const mira = await character("Mira");
    const kael = await character("Kael");
    // It writes the entry's transaction and leaves that of its rows.
    await prisma.ledgerEntry.update({
      where: { id: mira },
      data: { rowsXactId: 1n },
    });

    expect(await offered()).toEqual([kael]);
  });

  describe("with entries that lack what a later release added", () => {
    const recordedBefore = async (id: string) => {
      await prisma.ledgerEntry.update({
        where: { id },
        data: { rowsVersion: 1 },
      });
    };

    it("includes those from before the later release", async () => {
      const mira = await character("Mira");
      const kael = await character("Kael");
      await prisma.ledgerEntry.updateMany({ data: { rowsVersion: 1 } });
      const ilse = await character("Ilse");

      expect((await offered()).slice(0, 3)).toEqual([ilse, kael, mira]);
    });

    it("starts after those that the earlier release made when it ran again", async () => {
      await character("Mira");
      const kael = await character("Kael");
      await recordedBefore(kael);
      const ilse = await character("Ilse");

      expect(await offered()).toEqual([ilse]);
      expect(await reach()).toMatchObject({
        since: (await createdAt(kael)).toISOString(),
        limitedBy: "incomplete",
      });
    });
  });

  it("starts after a script's writes that have no entry", async () => {
    await character("Mira");
    const { sequence } = await prisma.ledgerEntry.findFirstOrThrow({
      orderBy: { sequence: "desc" },
      omit: { sequence: false },
    });
    await prisma.project.update({
      where: { id: world.projectId },
      data: { historyCompleteFrom: sequence },
    });
    const kael = await character("Kael");

    expect(await offered()).toEqual([kael]);
    expect(await reach()).toMatchObject({ limitedBy: "incomplete" });
  });

  describe("on the Free plan", () => {
    /** Makes the entries so far older than the plan's days. */
    const age = async () => {
      const long = new Date(Date.now() - 30 * DAY);
      await prisma.ledgerEntry.updateMany({ data: { createdAt: long } });
    };
    /** Fills the number of entries that the plan always keeps. */
    const fill = async () => {
      for (let made = 0; made < 100; made++) {
        await world.call("post", "/tags", { name: `Tag ${made}` }).expect(201);
      }
    };

    it("starts after the last entry that the plan drops, pruned or not", async () => {
      await character("Mira");
      const last = await character("Kael");
      await age();
      const since = (await createdAt(last)).toISOString();
      // Every write prunes in the background, at a time the test can't know.
      const prune = vi
        .spyOn(module.get(AuditLedgerService), "pruneForProject")
        .mockResolvedValue(0);
      await fill();
      vi.stubEnv("BILLING_ENABLED", "true");
      const oldest = await prisma.ledgerEntry.findFirstOrThrow({
        where: { targetModel: "Tag" },
        orderBy: { sequence: "asc" },
      });

      const unpruned = await offered();
      expect(unpruned).toHaveLength(100);
      expect(unpruned.at(-1)).toBe(oldest.id);
      expect(await reach()).toMatchObject({
        since,
        limitedBy: "history",
      });

      prune.mockRestore();
      await module.get(AuditLedgerService).pruneForProject(world.projectId);

      expect(await offered()).toEqual(unpruned);
      expect(await reach()).toMatchObject({
        since: oldest.createdAt.toISOString(),
        limitedBy: "history",
      });
      await world
        .call("post", "/restores", {
          at: new Date(Date.now() - 20 * DAY).toISOString(),
        })
        .expect(400);
    }, 60_000);

    it("starts after what an earlier release made when it ran again, also once the entries before that are dropped", async () => {
      await character("Mira");
      await age();
      const kael = await character("Kael");
      await prisma.ledgerEntry.update({
        where: { id: kael },
        data: { rowsVersion: 1 },
      });
      const ilse = await character("Ilse");
      const prune = vi
        .spyOn(module.get(AuditLedgerService), "pruneForProject")
        .mockResolvedValue(0);
      await fill();
      vi.stubEnv("BILLING_ENABLED", "true");

      const before = await offered();
      prune.mockRestore();
      const pruned = await module
        .get(AuditLedgerService)
        .pruneForProject(world.projectId);

      expect(pruned).toBeGreaterThan(0);
      expect(before.at(-1)).toBe(ilse);
      expect(await offered()).toEqual(before);
    });

    it("starts after what was dropped around an old sitting that is kept", async () => {
      await character("Mira");
      const sat = await character("Kael");
      await character("Ilse");
      await age();
      await fill();
      await prisma.ledgerEntry.update({
        where: { id: sat },
        data: {
          sittingOpenedAt: new Date(Date.now() - 30 * DAY),
          lastChangedAt: new Date(),
        },
      });
      vi.stubEnv("BILLING_ENABLED", "true");
      await module.get(AuditLedgerService).pruneForProject(world.projectId);
      expect(
        await prisma.ledgerEntry.count({ where: { targetModel: "Entity" } }),
      ).toBe(1);

      const list = await offered();
      expect(list).toHaveLength(100);
      expect(list).not.toContain(sat);
      await restoreBefore(list.at(-1)!);

      expect(await prisma.tag.count()).toBe(0);
      expect(await prisma.entity.count()).toBe(3);
    }, 60_000);
  });
});
