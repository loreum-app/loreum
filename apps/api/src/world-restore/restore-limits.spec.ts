import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { WorldRestore } from "@loreum/types";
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
import { RecordChanges } from "../audit/record-changes";
import { UNDO_LIMITS } from "../audit/world-moments";
import { stopStatementsAfter } from "../audit/world-pause";
import { WorldBusy } from "../common/database-conflicts";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { allowIncompleteEntries } from "../test/history-coverage";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { latestChange, restoresOf } from "../test/restores";
import { WorldRestoreService } from "./world-restore.service";

const FLAGS = [
  "QUESTS_ENABLED",
  "COLLABORATION_ENABLED",
  "SECRET_SECTIONS_ENABLED",
  "WORLD_RESTORE_ENABLED",
];
const MINUTE = 60_000;
const TOO_SLOW =
  "This took longer than Loreum allows, so it was stopped. Nothing in the world was changed. Try again, and choose a later moment if it is stopped again.";
const TOO_MUCH =
  "Too much was changed since then to restore it at once. Choose a later moment.";

/** What a restore may take: time, size, how often, and how long it holds the world. */
describe("The limits of a restore (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  let restores: WorldRestoreService;
  const { previewBefore, confirm, restoreBefore, settled } = restoresOf(
    (...request) => world.call(...request),
  );

  beforeAll(async () => {
    for (const flag of FLAGS) vi.stubEnv(flag, "true");
    ({ app, prisma, module } = await createTestApp());
    restores = module.get(WorldRestoreService);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const latest = () => latestChange(prisma, world.projectId);
  const start = (beforeEntryId: string) =>
    world.call("post", "/restores", { beforeEntryId });
  const isHeld = async () =>
    (
      await prisma.project.findUniqueOrThrow({
        where: { id: world.projectId },
        select: { restoringUntil: true },
      })
    ).restoringUntil !== null;

  describe("a job that is stopped", () => {
    // Real errors, as Prisma and Postgres give them.
    const OUT_OF_TIME: [string, () => Promise<unknown>][] = [
      [
        "between two statements",
        () =>
          prisma.$transaction(
            async (tx) => {
              await new Promise((resolve) => setTimeout(resolve, 150));
              await tx.$queryRaw`SELECT 1`;
            },
            { timeout: 50 },
          ),
      ],
      [
        "during a statement",
        () =>
          prisma.$transaction(async (tx) => {
            await stopStatementsAfter(tx, 50);
            await tx.$executeRaw`SELECT pg_sleep(1)`;
          }),
      ],
    ];

    it.each(OUT_OF_TIME)(
      "%s while the world is restored isn't run again, and says so",
      async (_when, runOutOfTime) => {
        await world.entity("CHARACTER", "Mira");
        const preview = await previewBefore(await latest());
        const restoreWorld = vi
          .spyOn(module.get(AuditLedgerService), "restoreWorld")
          .mockImplementation(async () => void (await runOutOfTime()));

        const ended = await confirm(preview);

        expect(ended).toMatchObject({ status: "failed", message: TOO_SLOW });
        expect(restoreWorld).toHaveBeenCalledTimes(1);
        expect(await isHeld()).toBe(false);
        expect(await prisma.entity.count()).toBe(1);
      },
    );

    it("while the preview is worked out isn't run again, and says so", async () => {
      await world.entity("CHARACTER", "Mira");
      const withPlan = vi
        .spyOn(
          restores as unknown as { withPlan: () => Promise<unknown> },
          "withPlan",
        )
        .mockImplementation(OUT_OF_TIME[0]![1]);

      const { body } = await start(await latest()).expect(201);

      expect(await settled(body.id as string)).toMatchObject({
        status: "failed",
        message: TOO_SLOW,
      });
      expect(withPlan).toHaveBeenCalledTimes(1);
    });

    it("because others kept changing the world isn't run again, and says so", async () => {
      await world.entity("CHARACTER", "Mira");
      const preview = await previewBefore(await latest());
      const restoreWorld = vi
        .spyOn(module.get(AuditLedgerService), "restoreWorld")
        .mockRejectedValue(new WorldBusy(world.projectId));

      expect(await confirm(preview)).toMatchObject({
        status: "failed",
        message: expect.stringMatching(/^Others were changing the world/),
      });
      expect(restoreWorld).toHaveBeenCalledTimes(1);
      expect(await isHeld()).toBe(false);
    });
  });

  it("refuses with the preview what couldn't be undone, without holding the world", async () => {
    await world.entity("CHARACTER", "Mira", { summary: "Dives. ".repeat(40) });
    const from = await latest();
    const { bytes } = UNDO_LIMITS;
    try {
      UNDO_LIMITS.bytes = 100;
      const { body } = await start(from).expect(201);

      expect(await settled(body.id as string)).toMatchObject({
        status: "failed",
        message: TOO_MUCH,
      });
    } finally {
      UNDO_LIMITS.bytes = bytes;
    }
    expect(
      await prisma.worldRestore.findFirstOrThrow({
        select: { pausedUntil: true },
      }),
    ).toEqual({ pausedUntil: null });
  });

  describe("in a day", () => {
    /** Earlier restores of this world, as many minutes ago as given. */
    const earlier = (
      minutesAgo: number[],
      restore: { status: "DONE" | "CANCELED"; undoneRestoreId?: string },
    ) =>
      prisma.worldRestore.createMany({
        data: minutesAgo.map((minutes) => ({
          projectId: world.projectId,
          at: new Date(),
          afterSequence: 0n,
          expiresAt: new Date(Date.now() + 24 * 60 * MINUTE),
          createdAt: new Date(Date.now() - minutes * MINUTE),
          ...restore,
        })),
      });
    const HOURS = Array.from({ length: 10 }, (_, hour) => 30 + hour * 60);

    /** Restores the world, and returns its entry and its id. */
    const restored = async () => {
      await world.entity("CHARACTER", "Mira");
      const { id } = await restoreBefore(await latest());
      return { id, entryId: await latest() };
    };

    it("undoes a restore though the world had all its restores and undos of the day", async () => {
      const { entryId } = await restored();
      await earlier(HOURS.slice(0, 5), { status: "DONE" });
      await earlier(HOURS, { status: "DONE", undoneRestoreId: "another" });

      await restoreBefore(entryId);

      expect(await prisma.entity.count()).toBe(1);
    });

    it("lets previews of that undo start only every ten minutes once the day's are used up", async () => {
      const { id, entryId } = await restored();
      await earlier([3, ...HOURS], { status: "CANCELED", undoneRestoreId: id });

      const refused = await start(entryId).expect(429);

      expect(refused.body.message).toBe(
        "This world had many previews of undoing a restore today. You can start another one in a few minutes.",
      );
      await prisma.worldRestore.updateMany({
        where: { undoneRestoreId: id },
        data: { createdAt: new Date(Date.now() - 11 * MINUTE) },
      });
      const { body } = await start(entryId).expect(201);
      // Its job reads the tables that the next test empties.
      await settled(body.id as string);
    });

    it("counts undoing an undo, and a second undo of one restore", async () => {
      const { entryId } = await restored();
      await restoreBefore(entryId);
      const undo = await latest();
      await earlier(HOURS, { status: "DONE", undoneRestoreId: "another" });

      for (const again of [undo, entryId]) {
        const refused = await start(again).expect(429);
        expect(refused.body.message).toBe(
          "A world can have 10 previews of undoing a restore a day. Try again tomorrow.",
        );
      }
    });

    it("refuses to confirm the sixth undo of an undo", async () => {
      const { entryId } = await restored();
      await restoreBefore(entryId);
      const preview = await previewBefore(await latest());
      await earlier(HOURS.slice(0, 5), {
        status: "DONE",
        undoneRestoreId: "another",
      });

      const refused = await world
        .call("post", `/restores/${preview.id}/apply`, {
          seen: preview.preview!.seen,
        })
        .expect(429);

      expect(refused.body.message).toBe(
        "Restores of a world can be undone 5 times a day. Try again tomorrow.",
      );
    });

    it("doesn't count undos as restores", async () => {
      await world.entity("CHARACTER", "Mira");
      await earlier(HOURS, { status: "DONE", undoneRestoreId: "another" });

      await restoreBefore(await latest());
    });
  });

  describe("the world", () => {
    it("is open again in the moment the restore is saved", async () => {
      await world.entity("CHARACTER", "Mira");
      const preview = await previewBefore(await latest());
      const ledger = module.get(AuditLedgerService);
      const restoreWorld = ledger.restoreWorld.bind(ledger);
      let heldAfter: boolean | undefined;
      vi.spyOn(ledger, "restoreWorld").mockImplementation(async (restore) => {
        await restoreWorld(restore);
        heldAfter = await isHeld();
      });

      expect((await confirm(preview)).status).toBe("done");

      expect(heldAfter).toBe(false);
    });

    it("isn't held for a new preview that nobody can confirm", async () => {
      allowIncompleteEntries();
      const { id: miraId } = await world.entity("CHARACTER", "Mira");
      const preview = await previewBefore(await latest());
      await prisma.entity.update({
        where: { id: miraId },
        data: { summary: "Written by something else." },
      });
      await world.entity("CHARACTER", "Kael");

      const again = await confirm(preview);

      expect(again).toMatchObject({
        status: "ready",
        message:
          "The world was changed after this preview was made, so the preview is new. Look through it again.",
      });
      expect(again.preview!.unexplained).toMatchObject([{ name: "Mira" }]);
      expect(await isHeld()).toBe(false);
      await world.entity("CHARACTER", "Orrin");
    });
  });

  it("goes on with other worlds when what follows one restore fails", async () => {
    const done = await Promise.all(
      ["first", "second"].map((slug) =>
        prisma.project.create({
          data: {
            name: slug,
            slug,
            ownerId: world.owner.userId,
            restores: {
              create: {
                status: "DONE",
                at: new Date(),
                afterSequence: 0n,
                expiresAt: new Date(),
                followUp: {
                  madePrivate: false,
                  pictures: [],
                  hidingChanged: false,
                },
              },
            },
          },
        }),
      ),
    );
    await prisma.$executeRaw`
      UPDATE "world_restores" SET "updatedAt" = now() - interval '1 hour'`;
    vi.spyOn(
      module.get(AuditLedgerService),
      "followRestore",
    ).mockRejectedValueOnce(new Error("Redis is away"));
    const announced = vi.spyOn(module.get(RecordChanges), "announceWorld");

    await restores.sweep();

    expect(announced).toHaveBeenCalledTimes(1);
    expect(done.map(({ id }) => id)).toContain(announced.mock.calls[0]![0]);
    const rows = await prisma.worldRestore.findMany();
    expect(rows.filter(({ followUp }) => followUp === null)).toHaveLength(1);
  });

  it("lists what the texts that stay change once every one is decided on", async () => {
    const words = ["The king is dead.", "The queen is ill."];
    for (const [index, name] of ["Mira", "Kael"].entries()) {
      await world.entity("CHARACTER", name, { summary: words[index] });
    }
    const from = await (async () => {
      await world
        .call("patch", "/entities/mira", { summary: "", notes: words[0] })
        .expect(200);
      return latest();
    })();
    await world
      .call("patch", "/entities/kael", { summary: "", notes: words[1] })
      .expect(200);
    const preview = await previewBefore(from);
    const [first, second] = preview.preview!.exposures;
    const choose = async (key: string): Promise<WorldRestore> => {
      const { body } = await world
        .call("patch", `/restores/${preview.id}`, { texts: { [key]: "keep" } })
        .expect(200);
      return body as WorldRestore;
    };

    const partly = await choose(first!.key);
    expect(partly.status).toBe("ready");
    const decided = await choose(second!.key);
    expect(decided.status).toBe("planning");

    const { preview: planned } = await settled(preview.id);
    expect(preview.preview!.counts).toEqual([
      { heading: "changed", kind: "character", count: 2 },
    ]);
    const { body: list } = await world
      .call("get", `/restores/${preview.id}/records`)
      .expect(200);
    expect(planned!.exposures.map(({ choice }) => choice)).toEqual([
      "keep",
      "keep",
    ]);
    expect(JSON.stringify(list.records)).not.toContain('"summary"');
  });
});
