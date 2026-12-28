import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { HistoryEntry } from "@loreum/types";
import { Queue } from "bullmq";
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
import { reachOf } from "../audit/world-moments";
import { WORLD_PAUSED_MESSAGE } from "../audit/world-pause";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { allowIncompleteEntries } from "../test/history-coverage";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { latestChange, restoresOf, setPause } from "../test/restores";
import { RestoreJobs } from "./restore-jobs";
import { WorldRestoreService } from "./world-restore.service";

const FLAGS = [
  "QUESTS_ENABLED",
  "COLLABORATION_ENABLED",
  "SECRET_SECTIONS_ENABLED",
  "WORLD_RESTORE_ENABLED",
];
const MINUTE = 60_000;

/** What happens around a restore: its jobs, its limits, and who is told. */
describe("The jobs of a restore (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  let restores: WorldRestoreService;
  const { previewBefore, restoreBefore, settled } = restoresOf((...request) =>
    world.call(...request),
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
  const change = async (
    method: "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
  ) => {
    const res = await world.call(method, path, body);
    if (res.status >= 300) {
      throw new Error(`${path}: ${res.status} ${res.text}`);
    }
    return latest();
  };
  const stored = (id: string) =>
    prisma.worldRestore.findUniqueOrThrow({ where: { id } });
  const names = async () =>
    (await prisma.entity.findMany({ orderBy: { name: "asc" } })).map(
      ({ name }) => name,
    );
  /** Confirms a preview without starting its job. */
  const confirmWithoutJob = async (id: string) => {
    await prisma.worldRestore.update({
      where: { id },
      data: { status: "APPLYING" },
    });
  };

  describe("a job", () => {
    it("that stalled and runs twice at once restores the world once", async () => {
      await world.entity("CHARACTER", "Mira");
      const { id } = await previewBefore(await latest());
      await confirmWithoutJob(id);

      await Promise.allSettled([restores.runApply(id), restores.runApply(id)]);
      // The queue tries the one that failed again.
      await restores.runApply(id);

      expect(await stored(id)).toMatchObject({ status: "DONE" });
      expect(await names()).toEqual([]);
      expect(
        await prisma.ledgerEntry.count({
          where: { restoreId: id, batch: true },
        }),
      ).toBe(1);
      await world.entity("CHARACTER", "Kael");
    }, 60_000);

    it("that stopped right after the restore was saved still tells open pages when it runs again", async () => {
      await world.entity("CHARACTER", "Mira");
      const { id } = await previewBefore(await latest());
      await confirmWithoutJob(id);
      const ledger = module.get(AuditLedgerService);
      const follow = vi
        .spyOn(ledger, "followRestore")
        .mockRejectedValueOnce(new Error("The server stopped"));
      const announced = vi.spyOn(module.get(RecordChanges), "announceWorld");

      await expect(restores.runApply(id)).rejects.toThrow("stopped");
      expect((await stored(id)).status).toBe("DONE");
      expect(announced).not.toHaveBeenCalled();
      await restores.runApply(id);

      expect(announced).toHaveBeenCalledWith(world.projectId);
      expect(follow).toHaveBeenCalledTimes(2);
      await restores.runApply(id);
      expect(follow).toHaveBeenCalledTimes(2);
    });

    it("that never ran again is made up for by the sweep", async () => {
      await world.entity("CHARACTER", "Mira");
      const { id } = await previewBefore(await latest());
      await confirmWithoutJob(id);
      vi.spyOn(
        module.get(AuditLedgerService),
        "followRestore",
      ).mockRejectedValueOnce(new Error("The server stopped"));
      await expect(restores.runApply(id)).rejects.toThrow("stopped");
      await prisma.$executeRaw`
        UPDATE "world_restores" SET "updatedAt" = now() - interval '1 hour'`;
      const announced = vi.spyOn(module.get(RecordChanges), "announceWorld");

      await restores.sweep();

      expect(announced).toHaveBeenCalledWith(world.projectId);
      expect((await stored(id)).followUp).toBeNull();
    });

    it("of a restore that was ended leaves the pause of another one", async () => {
      await world.entity("CHARACTER", "Mira");
      const { id } = await previewBefore(await latest());
      await prisma.worldRestore.update({
        where: { id },
        data: { status: "FAILED", pausedUntil: new Date(Date.now() + MINUTE) },
      });
      await setPause(
        prisma,
        world.projectId,
        new Date(Date.now() + 2 * MINUTE),
      );

      await restores.runApply(id);
      await (
        restores as unknown as {
          forget: (projectId: string, id: string) => Promise<void>;
        }
      ).forget(world.projectId, id);

      const refused = await world
        .call("post", "/entities", { type: "CHARACTER", name: "Kael" })
        .expect(409);
      expect(refused.body.message).toBe(WORLD_PAUSED_MESSAGE);
    });

    it("that the queue failed without saying so ends the restore after a minute", async () => {
      await world.entity("CHARACTER", "Mira");
      const { id } = await previewBefore(await latest());
      await confirmWithoutJob(id);
      const get = async () =>
        (await world.call("get", `/restores/${id}`).expect(200)).body;

      expect((await get()).status).toBe("applying");
      await prisma.$executeRaw`
        UPDATE "world_restores" SET "updatedAt" = now() - interval '61 seconds'`;

      expect(await get()).toMatchObject({
        status: "failed",
        message:
          "Something went wrong at Loreum, and it was reported to us. Nothing in the world was changed.",
      });
      await world.entity("CHARACTER", "Kael");
    });

    it("that finishes its preview while the queue is read keeps the preview", async () => {
      await world.entity("CHARACTER", "Mira");
      const { id } = await previewBefore(await latest());
      await prisma.$executeRaw`
        UPDATE "world_restores"
           SET "status" = 'PLANNING', "preview" = NULL,
               "updatedAt" = now() - interval '61 seconds'`;
      vi.spyOn(module.get(RestoreJobs), "underWay").mockImplementationOnce(
        async () => {
          await restores.runPlan(id);
          return new Set();
        },
      );

      const { body } = await world.call("get", `/restores/${id}`).expect(200);

      expect(body).toMatchObject({
        status: "ready",
        message: null,
        preview: { counts: [{ heading: "away", kind: "character", count: 1 }] },
      });
      expect(
        await prisma.worldRestoreRecord.findMany({ where: { restoreId: id } }),
      ).toMatchObject([{ name: "Mira" }]);
    });

    it("that takes long keeps its restore open", async () => {
      await world.entity("CHARACTER", "Mira");
      const beforeEntryId = await latest();
      let finish!: () => void;
      const finished = new Promise<void>((resolve) => (finish = resolve));
      const run = restores.runPlan.bind(restores);
      vi.spyOn(restores, "runPlan").mockImplementation(async (id) => {
        await finished;
        await run(id);
      });
      const { body } = await world
        .call("post", "/restores", { beforeEntryId })
        .expect(201);
      await prisma.$executeRaw`
        UPDATE "world_restores" SET "updatedAt" = now() - interval '10 minutes'`;

      const { body: open } = await world
        .call("get", `/restores/${body.id}`)
        .expect(200);
      finish();

      expect(open.status).toBe("planning");
      expect((await settled(body.id)).status).toBe("ready");
    });

    it("that can't be queued leaves nothing of the preview", async () => {
      await world.entity("CHARACTER", "Mira");
      const { id, preview } = await previewBefore(await latest());
      await world.entity("CHARACTER", "Kael");
      await confirmWithoutJob(id);
      vi.spyOn(Queue.prototype, "add").mockRejectedValue(
        new Error("Redis is away"),
      );

      // The world was changed, so the job wants to work out a new preview.
      await expect(restores.runApply(id)).rejects.toThrow();

      expect(preview).not.toBeNull();
      expect(await stored(id)).toMatchObject({
        status: "FAILED",
        preview: null,
      });
      expect(await prisma.worldRestoreRecord.count()).toBe(0);
      await world.entity("CHARACTER", "Orrin");
    });

    it("says so when the person who confirmed isn't an admin any more", async () => {
      const orrin = await world.join("AUTHOR", "Orrin");
      await world.entity("CHARACTER", "Mira");
      const { id } = await previewBefore(await latest());
      await confirmWithoutJob(id);
      await prisma.worldMember.update({
        where: { id: orrin.memberId },
        data: { isAdmin: false },
      });
      await prisma.worldRestore.update({
        where: { id },
        data: { userId: orrin.userId },
      });

      await restores.runApply(id);

      expect(await settled(id)).toMatchObject({
        status: "failed",
        message:
          "The person who confirmed this restore isn't an admin of the world any more. Nothing in the world was changed.",
      });
      expect(await names()).toEqual(["Mira"]);
    });
  });

  describe("confirming", () => {
    it("is refused when another admin decided something else meanwhile", async () => {
      await world.entity("CHARACTER", "Mira", {
        summary: "The king murdered his brother.",
      });
      const from = await change("patch", "/entities/mira", {
        summary: "",
        notes: "The king murdered his brother.",
      });
      const { id, preview } = await previewBefore(from);
      const [exposure] = preview!.exposures;
      const choose = async (choice: string) => {
        await world
          .call("patch", `/restores/${id}`, {
            texts: { [exposure!.key]: choice },
          })
          .expect(200);
        return (await settled(id)).preview!.seen;
      };

      const seen = await choose("keep");
      await choose("restore");

      await world.call("post", `/restores/${id}/apply`, { seen }).expect(409);
      expect(await choose("keep")).toBe(seen);
      await world.call("post", `/restores/${id}/apply`, { seen }).expect(200);
      expect((await settled(id)).status).toBe("done");
    });

    it("is refused once the preview has expired", async () => {
      await world.entity("CHARACTER", "Mira");
      const { id, preview } = await previewBefore(await latest());
      await prisma.worldRestore.update({
        where: { id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      const { body } = await world
        .call("post", `/restores/${id}/apply`, { seen: preview!.seen })
        .expect(409);

      expect(body.message).toMatch(/^This preview has expired/);
      expect(await names()).toEqual(["Mira"]);
    });

    it("is refused when the history doesn't go back that far any more", async () => {
      allowIncompleteEntries();
      await world.entity("CHARACTER", "Mira");
      const { id, preview } = await previewBefore(await latest());
      const { sequence } = await prisma.ledgerEntry.findFirstOrThrow({
        orderBy: { sequence: "desc" },
        select: { sequence: true },
      });
      await prisma.project.update({
        where: { id: world.projectId },
        data: { historyCompleteFrom: sequence },
      });

      const { body } = await world
        .call("post", `/restores/${id}/apply`, { seen: preview!.seen })
        .expect(409);

      expect(body.message).toMatch(/doesn't go back to this time any more/);
    });
  });

  it("tells players nothing of what a restore brings back", async () => {
    const vela = await world.join("PLAYER", "Vela");
    await world.entity("CHARACTER", "Mira");
    const from = await change("delete", "/entities/mira");
    const messages = await prisma.notification.count();

    await restoreBefore(from);

    expect(await prisma.notification.count()).toBe(messages);
    await world.as(vela, "get", "/entities/mira").expect(200);
  });

  describe("an older change of a restored record", () => {
    const summaryIs = async (summary: string | null) =>
      expect((await prisma.entity.findFirstOrThrow()).summary).toBe(summary);

    it("can be undone once the restore was undone, and says so before", async () => {
      await world.entity("CHARACTER", "Mira", { summary: "One." });
      const older = await change("patch", "/entities/mira", {
        summary: "Two.",
      });

      await restoreBefore(older);
      await summaryIs("One.");
      const refused = await world
        .call("post", `/history/${older}/undo`)
        .expect(409);
      expect(refused.body.message).toBe(
        "This item was changed by restoring the world after this entry. Undo that restore first, in the history of the world.",
      );

      await restoreBefore(await latest());
      await summaryIs("Two.");
      await world.call("post", `/history/${older}/undo`).expect(200);
      await summaryIs("One.");
    }, 60_000);

    it("can't be undone when the record was changed after the restore was undone", async () => {
      await world.entity("CHARACTER", "Mira", { summary: "One." });
      const older = await change("patch", "/entities/mira", {
        summary: "Two.",
      });
      await restoreBefore(older);
      await restoreBefore(await latest());
      await change("patch", "/entities/mira", { summary: "Three." });

      const { body } = await world
        .call("post", `/history/${older}/undo`)
        .expect(409);

      expect(body.message).toBe(
        "This item was changed after this entry; undo the later change first.",
      );
    }, 60_000);
  });

  describe("history that was loaded from a dump", () => {
    it("keeps changes apart that have one transaction id", async () => {
      await world.entity("CHARACTER", "Mira");
      const { xactId } = await prisma.ledgerEntry.findFirstOrThrow({
        orderBy: { sequence: "desc" },
        select: { xactId: true },
      });
      const from = await change("patch", "/entities/mira", { name: "Mirabel" });
      await world.entity("CHARACTER", "Kael");
      // Loaded into a server whose ids start again, a later change gets the
      // id that an earlier one had.
      allowIncompleteEntries();
      await prisma.ledgerEntry.updateMany({
        where: { id: from },
        data: { xactId, rowsXactId: xactId },
      });

      const entries: HistoryEntry[] = (
        await world.call("get", "/history").expect(200)
      ).body.entries;
      expect(entries.map((entry) => entry.canRestoreBefore)).toEqual([
        true,
        true,
        true,
        false,
      ]);
      await restoreBefore(from);

      expect(await names()).toEqual(["Mira"]);
    });

    it("still has all changes of one transaction together", async () => {
      await world.entity("CHARACTER", "Mira");
      await change("post", "/lore", { title: "Tides", content: "[[Mira]]." });
      // The rename changes the article too.
      const from = await change("patch", "/entities/mira", { name: "Mirabel" });
      const article = await prisma.ledgerEntry.findFirstOrThrow({
        where: { targetModel: "LoreArticle", operation: "UPDATE" },
      });
      const reach = await reachOf(prisma, world.projectId, null);
      expect(reach.since).not.toBeNull();

      await restoreBefore(article.id);

      expect(await names()).toEqual(["Mira"]);
      expect(article.operationId).toBe(from);
    });
  });
});
