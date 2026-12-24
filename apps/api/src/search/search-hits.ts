import { ServiceUnavailableException } from "@nestjs/common";
import type { EntityType } from "../../generated/prisma/client";
import { Prisma } from "../../generated/prisma/client";
import { PrismaClientKnownRequestError } from "../../generated/prisma/internal/prismaNamespace";
import { originalSqlState } from "../common/database-conflicts";
import type { Tx } from "../audit/record-snapshot";
import type { PrismaService } from "../prisma/prisma.service";
import type { Visibility } from "../world-access/visibility";
import type { SearchKind } from "@loreum/types";
import { SEARCH_BUSY, searchCancelled } from "./search-turns";
import { mistakesAllowed, type ParsedQuery } from "./search-text";

/*
 * Reads search_entries. Nothing here limits how many rows match: a limit
 * would count rows the reader may not see, which readableHits drops next.
 * What a search can cost is limited by time instead (see withSearchTime), and
 * the rows arrive in pages, so a common word doesn't fill the memory.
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

/** The kinds of the storyboard; see Visibility.readsStoryboard. */
export const STORYBOARD: ReadonlySet<SearchKind> = new Set([
  "work",
  "chapter",
  "scene",
  "plotline",
  "plot_point",
]);

/** How long one search may read matches, all its queries together. */
const TIME_LIMIT_MS = 3_000;
/** How long one waits for a database connection. */
const CONNECTION_WAIT_MS = 3_000;
/** Matching rows read at a time. */
const PAGE_ROWS = 2_000;
const QUERY_CANCELED = "57014";
export const SEARCH_TOO_SLOW =
  "This search took too long. Try again with a longer or less common word.";

/**
 * Runs `read` on one connection for at most TIME_LIMIT_MS, and answers 503
 * when that isn't enough or no connection is free. Once `signal` fires, no
 * further query is sent.
 */
export async function withSearchTime<T>(
  prisma: PrismaService,
  read: (tx: Tx) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  let endsAt: number | null = null;
  try {
    return await prisma.$transaction(
      async (tx) => {
        endsAt = Date.now() + TIME_LIMIT_MS;
        // Matches are spread over the table, and the index is worth using
        // even so: pages come from memory. The hits of a common word fit in
        // work_mem, and all of them are read.
        await tx.$executeRaw`SELECT
          set_config('random_page_cost', '1.1', true),
          set_config('work_mem', '32MB', true),
          set_config('cursor_tuple_fraction', '1', true)`;
        return read(withinTime(tx, endsAt, signal));
      },
      // The limits on statements end it first.
      { maxWait: CONNECTION_WAIT_MS, timeout: 2 * TIME_LIMIT_MS },
    );
  } catch (error) {
    if (originalSqlState(error) === QUERY_CANCELED) throw tooSlow();
    if (isTransactionTimeout(error)) {
      throw endsAt === null
        ? new ServiceUnavailableException(SEARCH_BUSY)
        : tooSlow();
    }
    throw error;
  }
}

const tooSlow = () => new ServiceUnavailableException(SEARCH_TOO_SLOW);

/** Whether Prisma got no connection in time, or ended the transaction. */
const isTransactionTimeout = (error: unknown) =>
  error instanceof PrismaClientKnownRequestError && error.code === "P2028";

/**
 * The transaction with each query limited to the time that is left of the
 * whole. Postgres limits single statements only, so without this a search
 * that sends many could take that long for each of them.
 */
function withinTime(tx: Tx, endsAt: number, signal?: AbortSignal): Tx {
  let before: Promise<unknown> = Promise.resolve();
  // One at a time, which is how a connection runs them anyway: the time left
  // is known when a query's turn comes.
  const limited = (query: () => Promise<unknown>) => {
    const result = before.then(async () => {
      if (signal?.aborted) throw searchCancelled();
      const left = endsAt - Date.now();
      if (left <= 0) throw tooSlow();
      await tx.$executeRaw`SELECT
        set_config('statement_timeout', ${String(left)}, true)`;
      return query();
    });
    before = result.catch(() => undefined);
    return result;
  };
  const limitedMethods = (target: object): object =>
    new Proxy(target, {
      get(of, name) {
        const value: unknown = Reflect.get(of, name);
        if (typeof value === "function") {
          return (...args: unknown[]) =>
            limited(() => Reflect.apply(value, of, args) as Promise<unknown>);
        }
        return typeof value === "object" && value !== null
          ? limitedMethods(value)
          : value;
      },
    });
  return limitedMethods(tx) as Tx;
}

/**
 * The rows that hold words of the query, for the records that hold all of
 * them, in pages of whole records. A restricted reader's query leaves out
 * what no rule could show them.
 */
export async function* findHits(
  tx: Tx,
  projectId: string,
  query: ParsedQuery,
  reader: Visibility,
): AsyncGenerator<SearchHit[]> {
  if (!query.words.length) return;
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
  yield* pages(
    tx,
    Prisma.sql`
      WITH hits AS (${hits}), records AS (
        SELECT "kind", "recordId" FROM hits
        GROUP BY 1, 2 HAVING bit_or(bit) = ${every}::int
      ) ${withEntity}`,
  );
}

/**
 * Names that resemble words of the query, for a query that no name matches
 * as typed. The caller decides which are near enough (see isMistyped).
 */
export async function* findSimilarNames(
  tx: Tx,
  projectId: string,
  words: readonly string[],
  reader: Visibility,
): AsyncGenerator<SearchHit[]> {
  // A name must resemble every word, so the most telling one is enough here.
  const [longest] = [...words].sort((a, b) => b.length - a.length);
  if (!longest || !mistakesAllowed(longest)) return;
  // One wrong letter leaves few of a short word's letter groups intact.
  const similarity = longest.length < 6 ? 0.2 : 0.3;
  await tx.$executeRaw`SELECT
    set_config('pg_trgm.word_similarity_threshold', ${String(similarity)}, true)`;
  yield* pages(
    tx,
    Prisma.sql`
      WITH hits AS (
        SELECT 0::int AS bit, * FROM (${columns}
          WHERE s."projectId" = ${projectId} AND s."isName"
            AND ${longest} <% s."nameKey" ${mayRead(reader)}) names
      ), records AS (SELECT DISTINCT "kind", "recordId" FROM hits)
      ${withEntity}`,
  );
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
  const storyboard = [...STORYBOARD];
  return Prisma.sql`
    ${
      reader.readsStoryboard
        ? Prisma.empty
        : Prisma.sql`AND s."kind" <> ALL(${storyboard}::text[])`
    }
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

type FoundRow = SearchHit & { bit: number };

/** The rows of a query for matches, a page of whole records at a time. */
async function* pages(tx: Tx, query: Prisma.Sql): AsyncGenerator<SearchHit[]> {
  await tx.$executeRaw`
    DECLARE search_hits NO SCROLL CURSOR FOR ${query}
    ORDER BY hits."kind" COLLATE "C", hits."recordId" COLLATE "C"`;
  let unfinished: FoundRow[] = [];
  for (;;) {
    const page = await tx.$queryRaw<FoundRow[]>(
      Prisma.sql`FETCH ${Prisma.raw(String(PAGE_ROWS))} FROM search_hits`,
    );
    const rows = unfinished.concat(page);
    const last = rows.at(-1);
    if (page.length < PAGE_ROWS || !last) {
      if (rows.length) yield combined(rows);
      break;
    }
    // The next page can have more rows of the last record.
    const from = rows.findIndex(
      (row) => row.recordId === last.recordId && row.kind === last.kind,
    );
    unfinished = rows.slice(from);
    if (from > 0) yield combined(rows.slice(0, from));
  }
  await tx.$executeRaw`CLOSE search_hits`;
}
