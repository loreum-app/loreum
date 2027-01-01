import type { INestApplicationContext } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { TestingModule } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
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
import { AppConfig } from "./config/app.config";
import { PrismaService } from "./prisma/prisma.service";
import { QueueWorkerGate } from "./queue/queue-worker-gate";
import { SharedRedis } from "./redis/shared-redis";
import { RestoreWorkerModule } from "./restore-worker.module";
import { cleanDatabase, createTestApp } from "./test/helpers";
import { questWorld, type QuestWorld } from "./test/quest-world";
import { latestChange, restoresOf } from "./test/restores";
import { RestoreWorkerPresence } from "./world-restore/restore-worker-presence";
import { WorldRestoreService } from "./world-restore/world-restore.service";

const SETTINGS = {
  QUESTS_ENABLED: "true",
  WORLD_RESTORE_ENABLED: "true",
  WORLD_RESTORE_WORKER: "separate",
};

/** The process that only restores worlds, beside an API that leaves it to it. */
describe("The restore worker (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  let worker: INestApplicationContext | null = null;
  const { restoreBefore, previewBefore } = restoresOf((...request) =>
    world.call(...request),
  );

  beforeAll(async () => {
    for (const [name, value] of Object.entries(SETTINGS)) {
      vi.stubEnv(name, value);
    }
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    await module
      .get(SharedRedis)
      .del(`${module.get(AppConfig).queuePrefix}:world-restore-worker`);
    world = await questWorld(app, prisma, module);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await stop();
  });

  async function start(isRunning = true): Promise<INestApplicationContext> {
    worker = await NestFactory.createApplicationContext(RestoreWorkerModule, {
      logger: ["error", "warn"],
      abortOnError: false,
    });
    await worker.get(RestoreWorkerPresence).announceWhile(() => isRunning);
    return worker;
  }

  async function stop(): Promise<void> {
    await worker?.get(QueueWorkerGate).stop();
    await worker?.close();
    worker = null;
  }

  it("refuses a preview while nothing would work it out, and keeps none", async () => {
    await world.entity("CHARACTER", "Mira");
    const beforeEntryId = await latestChange(prisma, world.projectId);

    const refused = await world.call("post", "/restores", { beforeEntryId });

    expect(refused.status).toBe(503);
    expect(refused.body.message).toBe(
      "Loreum can't restore worlds at the moment. Nothing was changed. Try again in a few minutes.",
    );
    expect(await prisma.worldRestore.count()).toBe(0);
  });

  it("refuses one too while the worker's slot isn't live", async () => {
    await start(false);
    await world.entity("CHARACTER", "Mira");
    const beforeEntryId = await latestChange(prisma, world.projectId);

    await world.call("post", "/restores", { beforeEntryId }).expect(503);
  });

  it("restores a world that the API doesn't restore itself", async () => {
    await start();
    const inApi = vi.spyOn(module.get(WorldRestoreService), "runApply");
    const inWorker = vi.spyOn(worker!.get(WorldRestoreService), "runApply");
    await world.entity("CHARACTER", "Mira");

    await restoreBefore(await latestChange(prisma, world.projectId));

    expect(await prisma.entity.count()).toBe(0);
    expect(inApi).not.toHaveBeenCalled();
    expect(inWorker).toHaveBeenCalledTimes(1);
  });

  it("finishes the restore under way before it stops", async () => {
    await start();
    await world.entity("CHARACTER", "Mira");
    const preview = await previewBefore(
      await latestChange(prisma, world.projectId),
    );
    const service = worker!.get(WorldRestoreService);
    const run = service.runApply.bind(service);
    let isDone = false;
    const started = new Promise<void>((resolve) => {
      vi.spyOn(service, "runApply").mockImplementation(async (id) => {
        resolve();
        await run(id);
        isDone = true;
      });
    });
    await world
      .call("post", `/restores/${preview.id}/apply`, {
        seen: preview.preview!.seen,
      })
      .expect(200);
    await started;

    await stop();

    expect(isDone).toBe(true);
    expect(await prisma.entity.count()).toBe(0);
  });
});
