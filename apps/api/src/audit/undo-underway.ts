import type { PrismaService } from "../prisma/prisma.service";
import type { Tx } from "./record-snapshot";

/*
 * Which undos run at this moment. An undo is one transaction, so nobody else
 * can read a row that says so until it is done. A shared advisory lock on the
 * entry can be seen at once. Postgres drops it with the transaction, also when
 * the server stops. It is shared, so nothing ever waits for it: the locks on
 * the records keep an entry from being undone twice.
 */

const LOCK_SPACE = "undo";

/** Shows that this transaction undoes the entry, until it ends. */
export async function showUndoUnderway(tx: Tx, entryId: string) {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock_shared(
      hashtext(${LOCK_SPACE}), hashtext(${entryId}))`;
}

/** Those of the entries that an undo was asked for and still runs for. */
export async function undosUnderway(
  prisma: PrismaService,
  entryIds: Iterable<string>,
): Promise<Set<string>> {
  const ids = [...new Set(entryIds)];
  if (!ids.length) return new Set();
  const found = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM unnest(${ids}::text[]) AS "id"
    WHERE hashtext("id") IN (
      SELECT "objid"::bigint::bit(32)::int FROM pg_locks
      WHERE "locktype" = 'advisory' AND "objsubid" = 2 AND "granted"
        AND "classid"::bigint::bit(32)::int = hashtext(${LOCK_SPACE})
        AND "database" = (
          SELECT "oid" FROM pg_database WHERE "datname" = current_database()))`;
  return new Set(found.map(({ id }) => id));
}
