import { ServiceUnavailableException } from "@nestjs/common";
import type { EntityType } from "../../generated/prisma/client";
import { Prisma } from "../../generated/prisma/client";
import { originalSqlState } from "../common/database-conflicts";
import type { PrismaService } from "../prisma/prisma.service";
import type { Visibility } from "../world-access/visibility";
import type { SearchKind } from "@loreum/types";
import { mistakesAllowed, type ParsedQuery } from "./search-text";

/*
 * Reads search_entries. Nothing here limits how many rows match: a limit
 * would count rows the reader may not see, which readableHits drops next.
 */

/** One row of the index that has words of the query. */
export interface SearchHit {
  source: string;
  partId: string;
  field: string;
  chunk: number;
  kind: SearchKind;
  recordId: string;
  gates: string[];
  secret: boolean;
  authorsOnly: boolean;
  isName: boolean;
  /** The name as names are compared, and as it is written; null for text. */
  nameKey: string | null;
  name: string | null;
  /** For what belongs to an entity: its type, kind, and custom type. */
  entityType: EntityType | null;
  entityKind: string | null;
  itemTypeId: string | null;
  /** The query's words the row has, one bit for each. */
  words: number;
}

/** How long a query may run in the database. */
const STATEMENT_TIMEOUT_MS = 3_000;
const QUERY_CANCELED = "57014";
export const SEARCH_TOO_SLOW =
  "This search took too long. Try again with a longer or less common word.";

/**
 * The rows that hold words of the query, for the records that hold all of
 * them. A restricted reader's query leaves out what no rule could show them.
 */
export async function findHits(
  prisma: PrismaService,
  projectId: string,
  query: ParsedQuery,
  reader: Visibility,
): Promise<SearchHit[]> {
  if (!query.words.length) return [];
  const every = 2 ** query.words.length - 1;
  const hits = Prisma.join(
    query.words.flatMap(({ text, inText }, at) => [
      Prisma.sql`SELECT ${2 ** at}::int AS bit, * FROM (${columns}
        WHERE s."projectId" = ${projectId} AND s."isName"
          AND s."nameKey" LIKE ${`%${text}%`} ${mayRead(reader)}) names`,
      ...(inText
        ? [
            Prisma.sql`SELECT ${2 ** at}::int AS bit, * FROM (${columns}
              WHERE s."projectId" = ${projectId} AND NOT s."isName"
                AND s."words" @@ ${inText}::tsquery ${mayRead(reader)}) texts`,
          ]
        : []),
    ]),
    " UNION ALL ",
  );
  const rows = await limitedQuery<SearchHit & { bit: number }>(
    prisma,
    Prisma.sql`
      WITH hits AS (${hits}), records AS (
        SELECT "kind", "recordId" FROM hits
        GROUP BY 1, 2 HAVING bit_or(bit) = ${every}::int
      ) ${withEntity}`,
  );
  return combined(rows);
}

/**
 * Names that resemble words of the query, for a query that no name matches
 * as typed. The caller decides which are near enough (see isMistyped).
 */
export async function findSimilarNames(
  prisma: PrismaService,
  projectId: string,
  words: readonly string[],
  reader: Visibility,
): Promise<SearchHit[]> {
  // A name must resemble every word, so the most telling one is enough here.
  const [longest] = [...words].sort((a, b) => b.length - a.length);
  if (!longest || !mistakesAllowed(longest)) return [];
  const rows = await limitedQuery<SearchHit & { bit: number }>(
    prisma,
    Prisma.sql`
      WITH hits AS (
        SELECT 0::int AS bit, * FROM (${columns}
          WHERE s."projectId" = ${projectId} AND s."isName"
            AND ${longest} <% s."nameKey" ${mayRead(reader)}) names
      ), records AS (SELECT DISTINCT "kind", "recordId" FROM hits)
      ${withEntity}`,
    // One wrong letter leaves few of a short word's letter groups intact.
    longest.length < 6 ? 0.2 : 0.3,
  );
  return combined(rows);
}

const columns = Prisma.sql`
  SELECT s."source", s."partId", s."field", s."chunk", s."kind", s."recordId",
    s."gates", s."secret", s."authorsOnly", s."isName", s."nameKey",
    CASE WHEN s."isName" THEN s."text" END AS "name"
  FROM "search_entries" s`;

const withEntity = Prisma.sql`
  SELECT hits.*, e."type"::text AS "entityType", e."kind" AS "entityKind",
    i."itemTypeId"
  FROM records
  LEFT JOIN "entities" e
    ON records."kind" = 'entity' AND e."id" = records."recordId"
  LEFT JOIN "items" i ON i."entityId" = e."id"
  JOIN hits ON hits."kind" = records."kind"
    AND hits."recordId" = records."recordId"`;

/**
 * Leaves out the authors' text and the sections not granted to the reader,
 * so a query does no work for them. readableHits checks both again.
 */
function mayRead(reader: Visibility): Prisma.Sql {
  if (!reader.restricted) return Prisma.empty;
  const own = [...reader.ownCharacters];
  const granted = [...reader.granted];
  return Prisma.sql`
    AND (NOT s."authorsOnly"
      OR (s."field" = 'secrets' AND s."recordId" = ANY(${own}::text[])))
    AND (s."source" <> 'text_sections' OR s."partId" = ANY(${granted}::text[]))`;
}

/** A row found for several words, once, with all of them. */
function combined(rows: (SearchHit & { bit: number })[]): SearchHit[] {
  const byRow = new Map<string, SearchHit>();
  for (const { bit, ...row } of rows) {
    const key = `${row.source} ${row.partId} ${row.chunk} ${row.field}`;
    const known = byRow.get(key);
    if (known) known.words |= bit;
    else byRow.set(key, { ...row, words: bit });
  }
  return [...byRow.values()];
}

async function limitedQuery<Row>(
  prisma: PrismaService,
  query: Prisma.Sql,
  similarity = 0.6,
): Promise<Row[]> {
  try {
    return await prisma.$transaction(async (tx) => {
      // Matches are spread over the table, and the index is worth using even
      // so: pages come from memory. The hits of a common word fit in work_mem.
      await tx.$executeRaw`SELECT
        set_config('random_page_cost', '1.1', true),
        set_config('work_mem', '32MB', true),
        set_config('statement_timeout', ${String(STATEMENT_TIMEOUT_MS)}, true),
        set_config('pg_trgm.word_similarity_threshold', ${String(similarity)}, true)`;
      return tx.$queryRaw<Row[]>(query);
    });
  } catch (error) {
    if (originalSqlState(error) === QUERY_CANCELED) {
      throw new ServiceUnavailableException(SEARCH_TOO_SLOW);
    }
    throw error;
  }
}
