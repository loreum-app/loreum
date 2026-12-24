import type { PrismaClient } from "../../generated/prisma/client";

/*
 * Adds rows that were in the world before the search index to it. Triggers
 * keep the index current from then on (see the search_entries migrations), so
 * this runs once after the deploy that adds the index, and again when an
 * operator asks for a rebuild. It works in small transactions and saves its
 * place, so it can stop and go on at any time while people write.
 */

/** Rows of one table indexed in one transaction. */
const BATCH = 100;

type Db = Pick<PrismaClient, "$queryRaw" | "$transaction" | "searchFill">;

/**
 * Indexes what is left, table by table. Returns how many rows it did. When
 * `shouldStop` answers true, the rest waits for the next call.
 */
export async function fillSearchIndex(
  db: Db,
  shouldStop: () => boolean = () => false,
): Promise<number> {
  let done = 0;
  const sources = await db.searchFill.findMany({
    where: { finishedAt: null },
    orderBy: { source: "asc" },
  });
  for (const { source, position } of sources) {
    let after: string | null = position;
    while (after !== null) {
      if (shouldStop()) return done;
      const batch = await fillBatch(db, source, after);
      done += batch.count;
      after = batch.last;
    }
  }
  return done;
}

/** Asks for every row to be indexed again; fillSearchIndex then does it. */
export async function restartSearchFill(db: Db): Promise<void> {
  await db.$queryRaw`
    UPDATE "search_fills" SET "position" = '', "finishedAt" = NULL
    RETURNING "source"`;
}

/**
 * The next rows after `after`, in the order of their ids. `last` is null when
 * there are no more.
 */
async function fillBatch(
  db: Db,
  source: string,
  after: string,
): Promise<{ count: number; last: string | null }> {
  const { ids, done } = await db.$transaction(
    async (tx) => {
      const next = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM search_next(${source}, ${after}, ${BATCH}::int) AS "id"`;
      const ids = next.map((row) => row.id);
      const indexed = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM search_refresh(${source}, ${ids}::text[], false) AS "id"`;
      return { ids, done: new Set(indexed.map((row) => row.id)) };
    },
    { timeout: 60_000 },
  );
  // A row someone was saving: each waits for its writer in a transaction of
  // its own, which holds no other row and so can't deadlock with a save.
  for (const id of ids.filter((id) => !done.has(id))) {
    await db.$queryRaw`
      SELECT "id" FROM search_refresh(${source}, ${[id]}::text[], true) AS "id"`;
  }
  const last = ids.length === BATCH ? ids.at(-1)! : null;
  await db.searchFill.updateMany({
    where: { source },
    data: last
      ? { position: last }
      : { position: ids.at(-1) ?? after, finishedAt: new Date() },
  });
  return { count: ids.length, last };
}
