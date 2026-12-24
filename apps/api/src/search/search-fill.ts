import type { PrismaClient } from "../../generated/prisma/client";

/*
 * Adds rows that were in the world before the search index to it. Triggers
 * keep the index current from then on (see the search_entries migrations), so
 * this runs once after the deploy that adds the index, and again when an
 * operator asks for a rebuild. It works in small transactions and saves its
 * place in each, so it can stop and go on at any time while people write, and
 * several processes that fill at once share the work.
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
    select: { source: true },
  });
  for (const { source } of sources) {
    let batch: Batch = { count: 0, state: "more" };
    while (batch.state !== "finished") {
      if (shouldStop()) return done;
      batch = await fillBatch(db, source, batch.state === "blocked");
      done += batch.count;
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

interface Batch {
  /** How many rows it indexed. */
  count: number;
  /** "blocked" when the next row was being saved by someone. */
  state: "more" | "blocked" | "finished";
}

/**
 * Indexes the next rows of a source, in the order of their ids, and saves how
 * far it came in the same transaction. The lock on the source's place makes
 * another process that fills wait, and then go on from there.
 *
 * It stops before a row that someone is saving. With `wait`, it does only the
 * next row and waits for its writer: a transaction that holds no other record
 * can't deadlock with a save.
 */
async function fillBatch(
  db: Db,
  source: string,
  wait: boolean,
): Promise<Batch> {
  const size = wait ? 1 : BATCH;
  return db.$transaction(
    async (tx): Promise<Batch> => {
      const [place] = await tx.$queryRaw<{ position: string }[]>`
        SELECT "position" FROM "search_fills"
        WHERE "source" = ${source} AND "finishedAt" IS NULL FOR UPDATE`;
      if (!place) return { count: 0, state: "finished" };
      const next = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id"
        FROM search_next(${source}, ${place.position}, ${size}::int) AS "id"`;
      const ids = next.map((row) => row.id);
      const indexed = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id"
        FROM search_refresh(${source}, ${ids}::text[], ${wait}) AS "id"`;
      const done = new Set(indexed.map((row) => row.id));
      // A row that is gone after waiting for it was deleted.
      const at = wait ? -1 : ids.findIndex((id) => !done.has(id));
      const passed = at < 0 ? ids : ids.slice(0, at);
      const finished = at < 0 && ids.length < size;
      await tx.searchFill.update({
        where: { source },
        data: {
          position: passed.at(-1) ?? place.position,
          ...(finished && { finishedAt: new Date() }),
        },
      });
      return {
        count: passed.length,
        state: finished ? "finished" : at < 0 ? "more" : "blocked",
      };
    },
    { timeout: 60_000 },
  );
}
