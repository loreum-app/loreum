import { BadRequestException } from "@nestjs/common";
import { Prisma, type WorldRestore } from "../../generated/prisma/client";
import { inRewriteBatches } from "../prisma/batches";
import { PLAIN_PROJECT_SETTINGS } from "../projects/plain-settings";
import {
  ENDS_COMPLETE_HISTORY,
  type EntryWithRows,
  HAS_ALL_ROWS,
  NEWEST_VERSION,
  type ReplacedRows,
  reversedRows,
  unknownColumns,
} from "./history-rows";
import { calendarSelect, statusCalendarOf } from "../timeline/era-calendar";
import { withCountingDates, writtenDatesIn } from "./written-dates";
import { digestOfRows, hasLeftDigest, isComparable } from "./left-rows";
import {
  columnsOf,
  EXTENSION_TABLE,
  INSERT_ORDER,
  isOutlineModel,
  keyWhere,
  type LedgerModel,
  MAIN_TABLE,
  rowsOfRecords,
  type Table,
  type TableRows,
  type Tx,
} from "./record-snapshot";
import {
  canonical,
  holdersOf,
  type OwnerRef,
  ownerKey,
  partKey,
  type Row,
  type RowsByKey,
  rowKey,
  storedRows,
} from "./world-rows";

/*
 * What a world was at an earlier moment, worked out backwards from what it is.
 * See docs/superpowers/specs/2026-12-24-world-restore.md, section 1.
 *
 * A moment is between two operations. An operation is what one transaction
 * recorded, or one sitting, and its place in the order is its last sequence:
 * record locks make two operations on one row run one after the other. A
 * moment is stored as the sequence that the last operation before it ended
 * with, 0 for the start of the history.
 */

/**
 * Entries with the same value belong to one operation. The time tells
 * transactions apart that have one id, from before and after the database was
 * loaded from a dump.
 */
const OPERATION = Prisma.sql`
  CASE WHEN "sittingOpenedAt" IS NOT NULL OR "xactId" IS NULL
    THEN "id" ELSE concat("xactId", '@', "xactStartedAt") END`;

/** A world's entries with the last sequence of the operation each is in. */
const placedEntries = (projectId: string) => Prisma.sql`
  SELECT *, max("sequence") OVER (PARTITION BY ${OPERATION}) AS "ends",
    max("createdAt") OVER (PARTITION BY ${OPERATION}) AS "finishedAt",
    ${NEWEST_VERSION} AS "newestVersion"
  FROM "ledger_entries" WHERE "projectId" = ${projectId}`;

export interface Reach {
  /** The earliest moment, as the sequence it follows. */
  after: bigint;
  /** When the earliest moment is; null while there is no earlier moment. */
  since: Date | null;
  /**
   * The import, or the undo of one, that was going on at the earliest moment as
   * far as the history can tell. Its beginning may be gone, so the world can't
   * be restored to before it.
   */
  cutImport: ImportRef | null;
}

/**
 * How far back a world can be restored. `retained` matches the entries that
 * its plan keeps (see AuditLedgerService); null when it keeps them all.
 */
export async function reachOf(
  tx: Tx,
  projectId: string,
  retained: Prisma.LedgerEntryWhereInput | null,
): Promise<Reach> {
  const { historyCompleteFrom } = await tx.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { historyCompleteFrom: true },
  });
  const [incomplete] = await tx.$queryRaw<{ ends: bigint | null }[]>`
    SELECT max("ends") AS "ends" FROM (${placedEntries(projectId)}) e
    WHERE ${ENDS_COMPLETE_HISTORY}`;
  // Nothing can be restored to before the world was made.
  const [made] = await tx.$queryRaw<{ ends: bigint | null }[]>`
    SELECT max("ends") AS "ends" FROM (${placedEntries(projectId)}) e
    WHERE "targetModel" = 'Project' AND "operation" = 'CREATE'`;
  const dropped = retained
    ? await tx.ledgerEntry.aggregate({
        where: { projectId, NOT: retained },
        _max: { sequence: true },
      })
    : null;
  const after = [
    made?.ends ?? 0n,
    dropped?._max.sequence ?? 0n,
    incomplete?.ends ?? 0n,
    historyCompleteFrom ?? 0n,
  ].reduce((a, b) => (a > b ? a : b));
  const [first] = await tx.$queryRaw<
    { since: Date | null; opensWith: bigint }[]
  >`
    SELECT
      min("sequence") FILTER (WHERE "ends" > ${after}) AS "opensWith",
      coalesce(
        max("finishedAt") FILTER (WHERE "ends" <= ${after}),
        min("createdAt") FILTER (WHERE "ends" > ${after})
      ) AS "since"
    FROM (${placedEntries(projectId)}) e
    HAVING bool_or("ends" > ${after})`;
  return {
    after,
    since: first?.since ?? null,
    cutImport:
      first && made?.ends !== after
        ? await importOf(tx, { projectId, sequence: first.opensWith })
        : null,
  };
}

/** Names an import, or its undo, in the history of a world. */
export interface ImportRef {
  importId: string;
  isUndo: boolean;
}

/** The import that wrote an entry, null for any other entry. */
export async function importOf(
  tx: Tx,
  entry: Prisma.LedgerEntryWhereInput & { projectId: string },
): Promise<ImportRef | null> {
  const found = await tx.ledgerEntry.findFirst({
    where: entry,
    select: { importId: true, operation: true },
  });
  return found?.importId
    ? { importId: found.importId, isUndo: found.operation === "UNDO" }
    : null;
}

/** A moment that a world can be restored to. */
export interface Moment {
  after: bigint;
  at: Date;
  /** The entry that opens the first operation after it. */
  nextEntryId: string;
}

/**
 * The moment just before the operation that this entry is part of. Null for an
 * entry that isn't there, or is from before the world's reach.
 */
export async function momentBefore(
  tx: Tx,
  projectId: string,
  entryId: string,
  reach: Reach,
): Promise<Moment | null> {
  const [found] = await tx.$queryRaw<{ ends: bigint; at: Date }[]>`
    WITH placed AS (${placedEntries(projectId)})
    SELECT e."ends", (
      SELECT min(coalesce(o."sittingOpenedAt", o."createdAt")) FROM placed o
      WHERE o."ends" = e."ends"
    ) AS "at"
    FROM placed e WHERE e."id" = ${entryId}`;
  return found && found.ends > reach.after
    ? momentAfter(tx, projectId, found.ends - 1n, found.at)
    : null;
}

/**
 * The moment after the last operation that was finished at this time. Null
 * for a time before the world's reach, and when nothing was changed since.
 */
export async function momentOf(
  tx: Tx,
  projectId: string,
  at: Date,
  reach: Reach,
): Promise<Moment | null> {
  if (!reach.since || at < reach.since) return null;
  const [found] = await tx.$queryRaw<{ ends: bigint | null }[]>`
    SELECT max("ends") AS "ends" FROM (${placedEntries(projectId)}) e
    WHERE "finishedAt" <= ${at}`;
  const ends = found?.ends ?? 0n;
  return momentAfter(
    tx,
    projectId,
    ends > reach.after ? ends : reach.after,
    at,
  );
}

/** Null when nothing was changed after it. */
async function momentAfter(
  tx: Tx,
  projectId: string,
  after: bigint,
  at: Date,
): Promise<Moment | null> {
  const [next] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM (${placedEntries(projectId)}) e WHERE "ends" > ${after}
    ORDER BY "ends", "sequence" LIMIT 1`;
  return next ? { after, at, nextEntryId: next.id } : null;
}

/** A text that automatic saves were extending at a moment. */
export interface OpenSitting {
  entryId: string;
  targetModel: string;
  targetId: string;
  openedAt: Date;
  lastChangedAt: Date;
}

/**
 * The sittings that were going on at the moment. History knows a text only
 * before and after a sitting. Left out is one whose start can't be worked out.
 */
export async function sittingsAt(
  tx: Tx,
  projectId: string,
  { after, at }: Pick<Moment, "after" | "at">,
): Promise<OpenSitting[]> {
  return tx.$queryRaw<OpenSitting[]>`
    SELECT "id" AS "entryId", "targetModel", "targetId",
      "sittingOpenedAt" AS "openedAt", "lastChangedAt"
    FROM "ledger_entries"
    WHERE "projectId" = ${projectId} AND "sittingOpenedAt" <= ${at}
      AND "lastChangedAt" > ${at} AND "sequence" <= ${after}
      AND ${HAS_ALL_ROWS}
    ORDER BY "sittingOpenedAt", "id"`;
}

/** Who made the changes after a moment, and to how many records each. */
export async function writersAfter(
  tx: Tx,
  projectId: string,
  after: bigint,
): Promise<{ userId: string; records: number }[]> {
  return tx.$queryRaw<{ userId: string; records: number }[]>`
    SELECT writer."userId",
      count(DISTINCT ("targetModel", "targetId"))::int AS "records"
    FROM (${placedEntries(projectId)}) e
    CROSS JOIN LATERAL unnest(
      CASE WHEN cardinality("contributorUserIds") > 0
        THEN "contributorUserIds" ELSE ARRAY["actorUserId"] END
    ) AS writer("userId")
    WHERE "ends" > ${after} AND writer."userId" IS NOT NULL
      -- An earlier restore's entry for the world itself.
      AND ("restoreId" IS NULL OR NOT "batch")
    GROUP BY writer."userId" ORDER BY "records" DESC, writer."userId"`;
}

export interface RestoreLimits {
  /** Records with history since the moment, and records that change. */
  records: number;
  /** Bytes of history, as the text of its JSON. */
  bytes: number;
}

/** The most a restore takes on; see the spec for the measurements. */
export const RESTORE_LIMITS: RestoreLimits = {
  records: 4_000,
  bytes: 40 * 1024 * 1024,
};

/**
 * For undoing a restore. It is twice as much, so that every restore can be
 * undone, also after some more work.
 */
export const UNDO_LIMITS: RestoreLimits = {
  records: 8_000,
  bytes: 80 * 1024 * 1024,
};

/**
 * The entries to take back for a moment, newest first: those of the
 * operations after it, and the chosen sittings that were going on at it.
 */
export async function entriesAfter(
  tx: Tx,
  projectId: string,
  after: bigint,
  sittings: readonly string[],
  limits: RestoreLimits,
): Promise<string[]> {
  const wanted = Prisma.sql`"ends" > ${after} OR "id" = ANY(${[...sittings]}::text[])`;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM (${placedEntries(projectId)}) e WHERE ${wanted}
    ORDER BY "sequence" DESC`;
  const ids = rows.map(({ id }) => id);
  const entries = Prisma.sql`FROM "ledger_entries" WHERE "id" = ANY(${ids})`;
  if (await isTooMuch(tx, entries, limits)) throw new MomentTooFar();
  return ids;
}

/**
 * Refuses a restore whose history is more than undoing it could take on, so
 * that every restore that is made can be undone.
 */
export async function assertUndoFits(
  tx: Tx,
  projectId: string,
  restoreId: string,
): Promise<void> {
  const entries = Prisma.sql`
    FROM "ledger_entries"
    WHERE "projectId" = ${projectId} AND "restoreId" = ${restoreId}`;
  if (await isTooMuch(tx, entries, UNDO_LIMITS)) throw new MomentTooFar();
}

/**
 * Whether these entries are more than the limits. Postgres compresses long
 * texts, some of them to a fiftieth, so their stored size only rules out what
 * is far too much without reading it. The limit is on the text itself, which
 * is what the restore holds in memory.
 */
async function isTooMuch(
  tx: Tx,
  entries: Prisma.Sql,
  limits: RestoreLimits,
): Promise<boolean> {
  const [stored] = await tx.$queryRaw<{ records: bigint; bytes: bigint }[]>`
    SELECT count(DISTINCT ("targetModel", "targetId")) AS "records",
      ${sumOf((column) => Prisma.sql`pg_column_size(${column})`)} AS "bytes"
    ${entries}`;
  if (stored!.records > BigInt(limits.records)) return true;
  if (stored!.bytes > BigInt(limits.bytes)) return true;
  const [read] = await tx.$queryRaw<{ bytes: bigint }[]>`
    SELECT ${sumOf((column) => Prisma.sql`octet_length(${column}::text)`)}
      AS "bytes" ${entries}`;
  return read!.bytes > BigInt(limits.bytes);
}

const sumOf = (sizeOf: (column: Prisma.Sql) => Prisma.Sql) => {
  const sizes = ["beforeData", "afterData", "restoreData", "replacedRows"].map(
    (name) => Prisma.sql`coalesce(${sizeOf(Prisma.raw(`"${name}"`))}, 0)`,
  );
  return Prisma.sql`coalesce(sum(${Prisma.join(sizes, " + ")}), 0)::bigint`;
};

export class MomentTooFar extends BadRequestException {
  constructor() {
    super(
      "Too much was changed since then to restore it at once. Choose a later moment.",
    );
  }
}

/** The history doesn't hold what a moment needs after all. */
export class HistoryGap extends Error {}

/** What the history says of a row that changed since a moment. */
export interface EarlierRow {
  /** Its key columns. */
  key: Row;
  /**
   * What it held at the moment: the columns that changed since, or all of
   * them when it doesn't exist now. Null when it didn't exist.
   */
  then: Row | null;
  /**
   * What the newest change since replaced: all of the row, when that change
   * removed it. Null when it added the row.
   */
  last: Row | null;
  /** The operation of that change. */
  lastOperation: string;
  /**
   * For a row that doesn't exist now: columns that the entry that removed it
   * doesn't know, with what the row held there (see unknownColumns).
   */
  unknown: Row;
}

export type EarlierRows = Map<Table, RowsByKey<EarlierRow>>;

export interface WorldThen {
  rows: EarlierRows;
  /**
   * Records whose newest entry says that it left something else than what is
   * stored: something was written without an entry.
   */
  mismatches: OwnerRef[];
}

type EntryRead = EntryWithRows & {
  id: string;
  targetModel: string;
  targetId: string;
  sittingOpenedAt: Date | null;
  xactStartedAt: Date | null;
};

/** Takes back the entries, newest first, and gives the rows this changes. */
export async function rowsAt(
  tx: Tx,
  projectId: string,
  entryIds: readonly string[],
): Promise<WorldThen> {
  const rows: EarlierRows = new Map();
  const removed: RemovedRows = new Map();
  const mismatches: OwnerRef[] = [];
  const met = new Set<string>();
  for (const ids of inRewriteBatches(entryIds)) {
    const found = await tx.ledgerEntry.findMany({
      where: { projectId, id: { in: ids } },
      orderBy: { sequence: "desc" },
      select: {
        id: true,
        targetModel: true,
        targetId: true,
        sittingOpenedAt: true,
        operation: true,
        beforeData: true,
        afterData: true,
        restoreData: true,
        replacedRows: true,
        rowsVersion: true,
        rowsXactId: true,
        xactId: true,
        xactStartedAt: true,
      },
    });
    const check = await newestLeft(tx, projectId, found, met);
    for (const entry of found) {
      if (check(entry, rows, removed)) {
        mismatches.push({
          model: entry.targetModel as LedgerModel,
          targetId: entry.targetId,
        });
      }
      takeBack(rows, removed, entry);
    }
  }
  return { rows, mismatches };
}

/**
 * Rows that changes since the moment replaced or removed, by what they were
 * part of (see holdersOf). Another record's entry can hold them, such as a
 * deleted tag's.
 */
type RemovedRows = Map<string, Map<string, { table: Table; key: string }>>;

function takeBack(
  all: EarlierRows,
  removed: RemovedRows,
  entry: EntryRead,
): void {
  const reversed = reversedRows(entry);
  if (!reversed) {
    throw new HistoryGap(`History entry ${entry.id} doesn't hold all its rows`);
  }
  const operation =
    entry.sittingOpenedAt === null
      ? `${entry.xactId}@${entry.xactStartedAt?.getTime()}`
      : entry.id;
  for (const table of INSERT_ORDER) {
    const written = reversed.rows[table] ?? [];
    const added = reversed.added[table] ?? [];
    if (!written.length && !added.length) continue;
    const places: RowsByKey<EarlierRow> = all.get(table) ?? new Map();
    all.set(table, places);
    const change = (row: Row, then: (was: Row | null) => Row | null) => {
      const key = rowKey(table, row);
      const place = places.get(key);
      const next = then(place?.then ?? null);
      if (place) {
        // The entry removed the row, which came back with other values since.
        const returns = !place.then && next;
        place.then = returns
          ? { ...unknownColumns(entry, table), ...next }
          : next;
      } else {
        places.set(key, {
          key: keyWhere(table, row),
          then: next,
          last: next && { ...next },
          lastOperation: operation,
          unknown: next ? unknownColumns(entry, table) : {},
        });
      }
    };
    for (const row of written) {
      const key = rowKey(table, row);
      for (const holder of holdersOf(table, row)) {
        const parts = removed.get(holder) ?? new Map();
        removed.set(holder, parts.set(`${table}${key}`, { table, key }));
      }
      change(row, (was) => ({ ...was, ...row }));
    }
    for (const row of added) change(row, () => null);
  }
}

/** Columns whose values the views show in another form, or that no entry holds. */
const NOT_COMPARED = new Set([
  "projectId",
  "createdAt",
  "updatedAt",
  "entityId",
  "beats",
  "startValue",
  "saidNo",
]);

/** Columns of a world that change without an entry. */
const UNRECORDED_OF_WORLD: ReadonlySet<string> = new Set([
  ...PLAIN_PROJECT_SETTINGS,
  "hiddenRecordCount",
  "grandfathered",
  "readOnlySince",
]);

/**
 * Compares the newest entry of each record with what is stored of it: all of
 * its rows, or only its main row for an entry without a digest of them.
 * Returns a test that is true for an entry whose record is something else now,
 * and nothing that is already taken back explains it. `met` holds the records
 * whose newest entry was seen.
 */
async function newestLeft(
  tx: Tx,
  projectId: string,
  entries: readonly EntryRead[],
  met: Set<string>,
): Promise<
  (entry: EntryRead, taken: EarlierRows, removed: RemovedRows) => boolean
> {
  const newest = new Map<string, EntryRead>();
  const ids = new Map<Table, Row[]>();
  const whole: OwnerRef[] = [];
  for (const entry of entries) {
    const model = entry.targetModel as LedgerModel;
    const key = ownerKey({ model, targetId: entry.targetId });
    if (met.has(key)) continue;
    met.add(key);
    const table = MAIN_TABLE[model];
    const hasDigest = hasLeftDigest(model) && isComparable(leftOf(entry));
    if (!hasDigest && (isOutlineModel(model) || !columnsOf(table).has("id"))) {
      continue;
    }
    newest.set(entry.id, entry);
    if (hasDigest) {
      whole.push({ model, targetId: entry.targetId });
      continue;
    }
    ids.set(table, [...(ids.get(table) ?? []), { id: entry.targetId }]);
  }
  const stored = new Map<Table, RowsByKey<Row>>();
  for (const [table, keys] of ids) {
    stored.set(table, await storedRows(tx, projectId, table, keys));
  }
  const records = await rowsOfRecords(
    tx,
    whole.map((ref) => ({ ...ref, projectId })),
  );
  const project = await tx.project.findUniqueOrThrow({
    where: { id: projectId },
    select: calendarSelect,
  });
  // As the entry's snapshot had them: a written date that the world's calendar
  // of then doesn't place where its number is was left out.
  const counting = (rows: TableRows, taken: EarlierRows): TableRows => {
    if (!writtenDatesIn(rows).size) return rows;
    const then = taken.get("project")?.values().next().value?.then;
    return withCountingDates(rows, statusCalendarOf({ ...project, ...then }));
  };
  return (entry, taken, removed) => {
    if (!newest.has(entry.id)) return false;
    const left = leftOf(entry);
    if (isComparable(left)) {
      const record = ownerKey({
        model: entry.targetModel as LedgerModel,
        targetId: entry.targetId,
      });
      const rows = asTakenBack(record, records.get(record), taken, removed);
      return digestOfRows(counting(rows, taken)) !== left;
    }
    const table = MAIN_TABLE[entry.targetModel as LedgerModel];
    const key = rowKey(table, { id: entry.targetId });
    const row = stored.get(table)?.get(key);
    const known = taken.get(table)?.get(key);
    const view = entry.afterData as Row | null;
    if (!view || !row) return !known && Boolean(view) !== Boolean(row);
    // An entity's view also holds its extension, whose columns come last.
    const covered = Object.values(EXTENSION_TABLE).flatMap((extension) =>
      table === "entity" ? [...columnsOf(extension)] : [],
    );
    const compared = counting({ [table]: [row] }, taken)[table]![0]!;
    return Object.entries(compared).some(
      ([column, value]) =>
        column in view &&
        !NOT_COMPARED.has(column) &&
        !(table === "project" && UNRECORDED_OF_WORLD.has(column)) &&
        !covered.includes(column) &&
        !(known?.then && column in known.then) &&
        canonical(view[column]) !== canonical(value),
    );
  };
}

const leftOf = (entry: EntryRead): string | undefined =>
  (entry.replacedRows as ReplacedRows | null)?.left;

/** The rows of a record with everything taken back that was so far. */
function asTakenBack(
  record: string,
  now: TableRows = {},
  taken: EarlierRows,
  removed: RemovedRows,
): TableRows {
  const rows: TableRows = {};
  const seen = new Set<string>();
  const add = (table: Table, key: string, row: Row | null) => {
    const id = `${table}${key}`;
    if (seen.has(id)) return;
    seen.add(id);
    const place = taken.get(table)?.get(key);
    const then = place ? place.then && { ...row, ...place.then } : row;
    if (then) (rows[table] ??= []).push(then);
  };
  for (const [table, stored] of Object.entries(now) as [Table, Row[]][]) {
    for (const row of stored) add(table, rowKey(table, row), row);
  }
  const holders = [record];
  for (const holder of holders) {
    for (const { table, key } of removed.get(holder)?.values() ?? []) {
      add(table, key, null);
    }
    // Rows can be part of a record through its cards, paths, and lines.
    if (holder !== record) continue;
    for (const [table, own] of Object.entries(rows) as [Table, Row[]][]) {
      if (columnsOf(table).has("id")) {
        holders.push(...own.map(({ id }) => partKey(table, id)));
      }
    }
  }
  return rows;
}

/**
 * The moment of the restore that each of these takes back, by the id of the
 * one that does. Left out for a restore that takes back an undo, since the
 * world is then as the first restore had made it. Taking that one back is an
 * undo again.
 */
export async function undoneMoments(
  db: Pick<Tx, "worldRestore">,
  restores: readonly Pick<WorldRestore, "id" | "at" | "undoneRestoreId">[],
): Promise<Map<string, string>> {
  const known = new Map(restores.map((restore) => [restore.id, restore]));
  let missing = missingFrom(known, restores);
  while (missing.length) {
    const found = await db.worldRestore.findMany({
      where: { id: { in: missing } },
      select: { id: true, at: true, undoneRestoreId: true },
    });
    for (const restore of found) known.set(restore.id, restore);
    missing = missingFrom(known, found);
  }
  const undoneBy = ({ undoneRestoreId }: { undoneRestoreId: string | null }) =>
    undoneRestoreId === null ? undefined : known.get(undoneRestoreId);
  return new Map(
    restores.flatMap((restore) => {
      const undone = undoneBy(restore);
      let steps = 0;
      for (let next = undone; next; next = undoneBy(next)) steps += 1;
      return undone && steps % 2 === 1
        ? [[restore.id, undone.at.toISOString()] as const]
        : [];
    }),
  );
}

/** The restores that these take back and that aren't known yet. */
const missingFrom = (
  known: ReadonlyMap<string, unknown>,
  restores: readonly { undoneRestoreId: string | null }[],
): string[] => [
  ...new Set(
    restores.flatMap(({ undoneRestoreId }) =>
      undoneRestoreId === null || known.has(undoneRestoreId)
        ? []
        : [undoneRestoreId],
    ),
  ),
];
