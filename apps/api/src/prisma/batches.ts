/**
 * How many records a change to many records handles at a time. An object, so
 * tests can lower the sizes and reach the places where two batches meet.
 */
export const batchSizes = {
  /**
   * How many records one query names. Several lists of ids fit in one query's
   * parameters, of which Prisma sends 32,766 at most.
   */
  query: 1_000,
  /**
   * How many records a change that rewrites whole texts reads and writes at a
   * time, before and after, so a world of long scenes fits in memory.
   */
  rewrite: 200,
  /**
   * How many records a change locks one by one. A change to more takes the
   * whole world instead: Postgres keeps every lock in a table all sessions
   * share, and some thousands of locks fill it, which fails other sessions'
   * queries too.
   */
  lock: 200,
};

export function* inBatches<T>(
  all: readonly T[],
  size = batchSizes.query,
): Generator<T[]> {
  for (let at = 0; at < all.length; at += size) {
    yield all.slice(at, at + size);
  }
}

export function inRewriteBatches<T>(all: readonly T[]): Generator<T[]> {
  return inBatches(all, batchSizes.rewrite);
}
