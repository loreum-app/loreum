import { Prisma, PrismaClient } from "../../generated/prisma/client";

/**
 * Sets the person behind history entries written before 0.13.0, which have
 * no `actorUserId`: the user for an entry made in the app, and the user who
 * created the API key or AI connection for one made with it. An entry whose
 * user, key, or connection has since been deleted keeps null and shows as
 * before.
 *
 * Entries are read in id order, `batchSize` at a time, and each batch is one
 * short UPDATE, so the table is never locked for long while the app runs.
 * Only entries with no `actorUserId` change, so running it again, or while
 * the app writes new entries, changes nothing that is already set.
 */
export async function backfillActorUsers(
  prisma: PrismaClient,
  options: { batchSize?: number; onBatch?: (progress: Progress) => void } = {},
): Promise<Progress> {
  const batchSize = options.batchSize ?? 5_000;
  const total: Progress = { scanned: 0, updated: 0 };
  let after = "";
  for (;;) {
    const [batch] = await prisma.$queryRaw<
      { last: string | null; scanned: bigint; updated: bigint }[]
    >(Prisma.sql`
      WITH batch AS (
        SELECT "id", "actorType", "actorId"
        FROM "ledger_entries"
        WHERE "actorUserId" IS NULL AND "id" > ${after}
        ORDER BY "id"
        LIMIT ${batchSize}
      ),
      resolved AS (
        SELECT b."id",
          CASE b."actorType"
            WHEN 'user' THEN u."id"
            WHEN 'api_key' THEN ak."userId"
            WHEN 'oauth_connection' THEN mc."userId"
          END AS "userId"
        FROM batch b
        LEFT JOIN "users" u
          ON b."actorType" = 'user' AND u."id" = b."actorId"
        LEFT JOIN "api_keys" ak
          ON b."actorType" = 'api_key' AND ak."id" = b."actorId"
        LEFT JOIN "mcp_connections" mc
          ON b."actorType" = 'oauth_connection' AND mc."id" = b."actorId"
      ),
      updated AS (
        UPDATE "ledger_entries" le
        SET "actorUserId" = r."userId"
        FROM resolved r
        WHERE le."id" = r."id"
          AND r."userId" IS NOT NULL
          AND le."actorUserId" IS NULL
        RETURNING le."id"
      )
      SELECT
        (SELECT MAX("id") FROM batch) AS "last",
        (SELECT COUNT(*) FROM batch) AS "scanned",
        (SELECT COUNT(*) FROM updated) AS "updated"
    `);
    if (!batch?.last) return total;
    total.scanned += Number(batch.scanned);
    total.updated += Number(batch.updated);
    options.onBatch?.({ ...total });
    after = batch.last;
  }
}

export interface Progress {
  /** Entries without a person that were looked at. */
  scanned: number;
  /** Entries given a person. */
  updated: number;
}
