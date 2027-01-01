import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { differences, type StoredWorld } from "../test/history-coverage";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import type { TestMcpClient } from "../test/mcp-client";
import {
  agentOf,
  randomChanges,
  randomFrom,
  storedWorlds,
} from "../test/random-changes";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { AuditLedgerService } from "./audit-ledger.service";
import { historyMark, planRestore } from "./restore-plan";

/** Each seed is a world of its own. */
const SEEDS = [1, 2, 3];
const STEPS = 115;
/** How many of the moments the world goes to and is compared at. */
const RETURNS = 12;

interface Moment {
  step: string;
  rows: StoredWorld;
  after: bigint;
}

/*
 * Random changes of every kind, and restores to random moments between them.
 * Nothing in the world is secret, so a restore gives every row back.
 */
describe("A world with random changes restored to random moments (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let ledger: AuditLedgerService;
  let world: QuestWorld;
  let agent: TestMcpClient;

  beforeAll(async () => {
    for (const flag of [
      "QUESTS_ENABLED",
      "COLLABORATION_ENABLED",
      "SECRET_SECTIONS_ENABLED",
      "MAP_LAYERS_ENABLED",
    ]) {
      vi.stubEnv(flag, "true");
    }
    ({ app, prisma, module } = await createTestApp({
      imageStorage: new InMemoryImageStorage(),
    }));
    ledger = module.get(AuditLedgerService);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
    agent = await agentOf(app, module, world);
  });

  const setting = () => ({ app, prisma, module, world, agent });

  const newest = () =>
    prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId: world.projectId },
      orderBy: { sequence: "desc" },
      omit: { sequence: false },
    });

  async function restoreTo({ after }: Moment) {
    const { mark, plan } = await prisma.$transaction(
      async (tx) => ({
        mark: await historyMark(tx, world.projectId),
        plan: await planRestore(
          tx,
          world.projectId,
          { after },
          { beforeSittings: [], keepTexts: new Set() },
        ),
      }),
      { timeout: 60_000 },
    );
    expect(plan.unexplained).toEqual([]);
    const { id } = await prisma.worldRestore.create({
      data: {
        projectId: world.projectId,
        at: new Date(),
        afterSequence: after,
        status: "DONE",
        expiresAt: new Date(),
      },
    });
    await ledger.restoreWorld({
      projectId: world.projectId,
      restoreId: id,
      actor: { type: "user", id: world.owner.userId },
      plan,
      mark,
      accepted: new Set(),
      finish: async () => {},
    });
  }

  const everMade = new Set<string>();

  it.each(SEEDS)(
    "has every row it had then, for seed %i",
    async (seed) => {
      const random = randomFrom(seed);
      const { kinds, pick } = randomChanges(setting(), random);
      const moments: Moment[] = [];
      const compare = async (moment: Moment) =>
        expect(
          differences(moment.rows, await storedWorlds(prisma)),
          `seed ${seed}, after step ${moment.step}`,
        ).toEqual([]);
      const names = Object.keys(kinds);

      for (let step = 0; step < STEPS; step++) {
        // The first steps make something of each kind that others need.
        const kind = step < names.length ? names[step]! : pick(names)!;
        if (await kinds[kind]!()) everMade.add(kind);
        moments.push({
          step: `${step} (${kind})`,
          rows: await storedWorlds(prisma),
          after: (await newest()).sequence,
        });
        // Work goes on after some restores.
        if (step > names.length && step % 15 === 0) {
          const moment = pick(moments)!;
          await restoreTo(moment);
          await compare(moment);
        }
      }
      for (let returned = 0; returned < RETURNS; returned++) {
        const moment = pick(moments)!;
        await restoreTo(moment);
        await compare(moment);
      }
    },
    280_000,
  );

  it("had changes of every kind", () => {
    const { kinds } = randomChanges(setting(), randomFrom(0));
    expect([...everMade].sort()).toEqual(Object.keys(kinds).sort());
  });
});
