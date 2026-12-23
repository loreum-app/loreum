import { setTimeout as sleep } from "node:timers/promises";
import type { Prisma } from "../../generated/prisma/client";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * Runs `work` in a transaction that stays open until `commit` is called, so a
 * test can start a request while the change is made but not committed.
 */
export async function heldTransaction(
  prisma: PrismaService,
  work: (tx: Prisma.TransactionClient) => Promise<unknown>,
): Promise<{ commit: () => Promise<void> }> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let worked!: () => void;
  const ready = new Promise<void>((resolve) => (worked = resolve));
  const done = prisma.$transaction(
    async (tx) => {
      await work(tx);
      worked();
      await released;
    },
    { timeout: 20_000 },
  );
  // A failure of `work` ends the wait too.
  await Promise.race([ready, done]);
  return {
    commit: async () => {
      release();
      await done;
    },
  };
}

/** Resolves once `count` sessions of this database wait for a lock. */
export async function sessionsWait(
  prisma: PrismaService,
  count = 1,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    // pg_locks covers the whole server, where other test runs wait too.
    const [row] = await prisma.$queryRaw<{ waiting: bigint }[]>`
      SELECT count(DISTINCT pid) AS waiting FROM pg_locks
      WHERE NOT granted
        AND pid IN (
          SELECT pid FROM pg_stat_activity WHERE datname = current_database())`;
    if ((row?.waiting ?? 0n) >= BigInt(count)) return;
    await sleep(25);
  }
  throw new Error(`Fewer than ${count} sessions started waiting for a lock.`);
}
