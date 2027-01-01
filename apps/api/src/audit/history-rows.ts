import { omit } from "../common/utils/omit";
import { Prisma } from "../../generated/prisma/client";
import {
  addedKeys,
  expandStored,
  mergeColumns,
  pointerRows,
  type RecordSnapshot,
  type StoredRestore,
  type Table,
  type TableRows,
  type Tx,
  withStoredDefaults,
} from "./record-snapshot";
import { emptyDates, emptyDatesOfRemoved } from "./written-dates";
import { leftDigest } from "./left-rows";

/*
 * Which rows a history entry changed, and what they were before it. An undo
 * needs only what it writes back (restoreData). Restoring a world to an
 * earlier moment needs every row of every change since then, including those
 * of undos. See docs/superpowers/specs/2026-12-24-world-restore.md.
 */

/**
 * The recorded tables and columns that an entry written now covers. A release
 * that records another table or column raises this, and says in reversedRows how
 * an entry without it is read.
 */
export const ROWS_VERSION = 2;

/**
 * Entries of 0.19 have version 1. They lack a relationship's family, a world's
 * own months, and dates as they were written, which were empty then: a deleted
 * row is read with none, and an updated one keeps what it has. The number of
 * such a date was recorded, and a written date counts only beside its number.
 *
 * That holds for the entries before the world's first one of version 2, the
 * only kind that fills those columns. A later entry of version 1 is from when
 * 0.19 ran again, and what it lacks is lost: see ENDS_COMPLETE_HISTORY.
 */
const OLDEST_READ_VERSION = 1;

/** hasAllRows, for a query of the ledger. */
export const HAS_ALL_ROWS = Prisma.sql`(
  "rowsVersion" BETWEEN ${OLDEST_READ_VERSION} AND ${ROWS_VERSION}
  AND "rowsXactId" = "xactId")`;

/**
 * The highest version among an entry and those before it, for a query of one
 * world's entries.
 */
export const NEWEST_VERSION = Prisma.sql`
  max("rowsVersion") OVER (ORDER BY "sequence")`;

/**
 * Whether an earlier release recorded this entry when it ran again, for a query
 * that has NEWEST_VERSION as "newestVersion". Only the entries before it show
 * that.
 */
export const IS_OF_RETURNED_RELEASE = Prisma.sql`"rowsVersion" < "newestVersion"`;

/** Whether a world can only be restored to after this entry; for such a query. */
export const ENDS_COMPLETE_HISTORY = Prisma.sql`(
  ${HAS_ALL_ROWS} IS NOT TRUE OR ${IS_OF_RETURNED_RELEASE})`;

/**
 * The columns that entries of this version don't know, with what a row that
 * one of them removed held there.
 */
export function unknownColumns(
  { rowsVersion }: Pick<EntryWithRows, "rowsVersion">,
  table: Table,
): Record<string, null> {
  if (rowsVersion !== 1) return {};
  return {
    ...(table === "relationship" && { family: null }),
    ...emptyDates()[table]?.[0],
  };
}

/** What ledger_entries.replacedRows holds besides restoreData. */
export interface ReplacedRows {
  /**
   * An undo's record as the undo found it, stored as restoreData stores an
   * update's or a delete's.
   */
  record?: StoredRestore;
  /** Rows of other records as they were: their key and the changed columns. */
  rows?: TableRows;
  /** The keys of the rows the change added. */
  added?: TableRows;
  /** A digest of the record's rows after the change (see left-rows.ts). */
  left?: string;
}

/** The part of an entry that says how to take its rows back. */
export interface StoredRows {
  rowsVersion: number | null;
  replacedRows: Prisma.InputJsonValue | typeof Prisma.DbNull;
}

const INCOMPLETE: StoredRows = {
  rowsVersion: null,
  replacedRows: Prisma.DbNull,
};

function complete(replaced: ReplacedRows): StoredRows {
  const stored: ReplacedRows = {
    ...(replaced.record && { record: replaced.record }),
    ...(hasRows(replaced.rows) && { rows: replaced.rows }),
    ...(hasRows(replaced.added) && { added: replaced.added }),
    ...(replaced.left && { left: replaced.left }),
  };
  return {
    rowsVersion: ROWS_VERSION,
    replacedRows: Object.keys(stored).length
      ? (stored as unknown as Prisma.InputJsonValue)
      : Prisma.DbNull,
  };
}

function hasRows(rows: TableRows | undefined): boolean {
  return Object.values(rows ?? {}).some((list) => list?.length);
}

/** For the entry of a change whose undo writes `before` back. */
export function rowsOfChange(
  operation: "CREATE" | "UPDATE" | "DELETE",
  before: RecordSnapshot | null,
  after: RecordSnapshot | null,
): StoredRows {
  switch (operation) {
    case "CREATE":
      return after
        ? complete({ added: addedKeys(null, after), left: leftDigest(after) })
        : INCOMPLETE;
    case "UPDATE":
      return before && after
        ? complete({
            rows: emptyDatesOfRemoved(before.rows, after.rows),
            added: addedKeys(before, after),
            left: leftDigest(after),
          })
        : INCOMPLETE;
    case "DELETE":
      return before ? complete({ rows: before.linkedRows }) : INCOMPLETE;
  }
}

/**
 * For the entry of an undo. `restoreData` is what the entry stores there; the
 * secret sections in it aren't stored again.
 */
export function rowsOfUndo(
  undone: ReplacedRows,
  restoreData: RecordSnapshot | null,
): StoredRows {
  const { record } = undone;
  if (!record || !restoreData?.rows.textSection) return complete(undone);
  const rows = omit(record.rows, "textSection");
  return complete({ ...undone, record: { ...record, rows } });
}

/** The same, for an entry whose change also replaced and added these rows. */
export function alsoReplaced(
  stored: StoredRows,
  rows: TableRows,
  added: TableRows = {},
): StoredRows {
  if (stored.rowsVersion === null || (!hasRows(rows) && !hasRows(added))) {
    return stored;
  }
  const replaced = (
    stored.replacedRows === Prisma.DbNull ? {} : stored.replacedRows
  ) as ReplacedRows;
  return complete({
    ...replaced,
    rows: mergeColumns(replaced.rows ?? {}, rows),
    added: mergeColumns(replaced.added ?? {}, added),
  });
}

/** For the entry of an undo that changed rows it can't name. */
export const UNKNOWN_ROWS = INCOMPLETE;

/** What reversedRows reads of an entry. */
export interface EntryWithRows {
  operation: string;
  beforeData: unknown;
  afterData: unknown;
  restoreData: unknown;
  replacedRows: unknown;
  rowsVersion: number | null;
  rowsXactId: bigint | null;
  xactId: bigint | null;
}

/**
 * Whether the entry holds every row its change replaced. The transaction ids
 * differ when a release that doesn't know rowsVersion extended the entry with
 * a later save.
 */
export function hasAllRows(
  entry: Pick<EntryWithRows, "rowsVersion" | "rowsXactId" | "xactId">,
): boolean {
  return (
    entry.rowsVersion !== null &&
    entry.rowsVersion >= OLDEST_READ_VERSION &&
    entry.rowsVersion <= ROWS_VERSION &&
    entry.xactId !== null &&
    entry.rowsXactId === entry.xactId
  );
}

function removesRecord(entry: EntryWithRows): boolean {
  return (
    entry.operation === "DELETE" ||
    (entry.operation === "UNDO" && entry.afterData === null)
  );
}

/** How to take an entry's change back, row by row. */
export interface ReversedRows {
  /**
   * What rows held before the change. A row that exists keeps the columns that
   * aren't named here; one that doesn't exist is named with all of them.
   */
  rows: TableRows;
  /** The keys of rows that the change added. */
  added: TableRows;
}

/**
 * The rows an entry's change replaced and added. Null when the entry doesn't
 * hold them all (see hasAllRows).
 */
export function reversedRows(entry: EntryWithRows): ReversedRows | null {
  if (!hasAllRows(entry)) return null;
  const isUndo = entry.operation === "UNDO";
  const replaced = (entry.replacedRows ?? {}) as ReplacedRows;
  const restore = entry.restoreData as StoredRestore | null;
  const stored = isUndo ? replaced.record : restore;
  const record = stored
    ? expandStored(stored, entry.beforeData as Record<string, unknown> | null)
    : null;
  // An update leaves out columns that it didn't change. What a delete, or the
  // undo of a creation, leaves out had the default.
  const isWhole = record !== null && removesRecord(entry);
  const own = mergeColumns(record?.rows ?? {}, record?.cascade ?? {});
  return {
    rows: mergeColumns(
      isWhole ? withStoredDefaults(own) : own,
      pointerRows(record?.pointers ?? []),
      replaced.rows ?? {},
      isUndo ? (restore?.rows ?? {}) : {},
    ),
    added: mergeColumns(record?.addedKeys ?? {}, replaced.added ?? {}),
  };
}

/**
 * Notes that rows of these worlds change without a history entry that says
 * how: the worlds can't be restored to a moment before this. Call it in the
 * transaction that writes them.
 */
export async function markHistoryIncomplete(
  tx: Tx,
  projectIds: Iterable<string>,
): Promise<void> {
  const ids = [...new Set(projectIds)].sort();
  if (!ids.length) return;
  // Every entry that exists or is being written has a lower or the same
  // sequence. Raw SQL leaves updatedAt alone.
  await tx.$executeRaw`
    UPDATE "projects" SET "historyCompleteFrom" =
      (SELECT "last_value" FROM "ledger_entries_sequence_seq")
     WHERE "id" = ANY(${ids}::text[])`;
}
