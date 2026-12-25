import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { heldTransaction, sessionsWait } from "../test/held-transaction";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { lockRecord } from "./record-snapshot";

/** What a save waits for when a change holds its whole world. */
describe("The lock on a world (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;

  beforeAll(async () => {
    process.env.QUESTS_ENABLED = "true";
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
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
    await world.entity("CHARACTER", "Mira");
  });

  /** Holds a world alone, as a change to very many records does. */
  const holdWorld = (projectId: string) =>
    heldTransaction(
      prisma,
      (tx) =>
        tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`world:${projectId}`}))`,
    );

  const save = async () => {
    const saved = await world.call("patch", "/entities/mira", {
      summary: "A pilot",
    });
    return saved.status;
  };

  it("makes the save of one record wait for a change that holds the world", async () => {
    const change = await holdWorld(world.projectId);
    let answered = false;
    const saving = save().then((status) => {
      answered = true;
      return status;
    });

    await sessionsWait(prisma);
    expect(answered).toBe(false);
    await change.commit();

    expect(await saving).toBe(200);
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
});
