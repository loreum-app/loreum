import { createHash } from "node:crypto";
import {
  INSERT_ORDER,
  isOutlineModel,
  type LedgerModel,
  type RecordSnapshot,
  type Table,
  type TableRows,
} from "./record-snapshot";
import { canonical, type Row, rowKey } from "./world-rows";

/*
 * What a change left of its record, kept in its history entry as a digest of
 * all the record's rows. Restoring a world compares it with the rows that are
 * stored, and so notices a row that something wrote without an entry.
 */

/**
 * Raise it when a digest of the same content comes out differently, such as
 * after a migration that fills or drops a recorded column. Entries with
 * another version are compared by their record's main row only.
 */
const VERSION = 1;

/** Who knows a record is no part of it, and former addresses are derived. */
const NOT_OF_THE_RECORD: ReadonlySet<Table> = new Set<Table>([
  "knowledgeGrant",
  "entityFormerSlug",
]);

/** Columns that change without an entry. */
const UNRECORDED: ReadonlySet<string> = new Set([
  "projectId",
  "createdAt",
  "updatedAt",
  // Never goes back to false; see StoryFact.
  "saidNo",
  // The words of conditions and outcomes, which follow a renamed fact.
  "onlyIf",
  "makesTrue",
]);

/** Whether entries for records of this kind hold a digest. */
export function hasLeftDigest(model: LedgerModel): boolean {
  // Most of a world's settings aren't recorded.
  return !isOutlineModel(model) && model !== "Project";
}

/** The digest for an entry; undefined for a kind that has none. */
export function leftDigest(after: RecordSnapshot): string | undefined {
  return hasLeftDigest(after.model) ? digestOfRows(after.rows) : undefined;
}

export function isComparable(left: string | undefined): left is string {
  return left !== undefined && left.startsWith(`${VERSION}:`);
}

export function digestOfRows(rows: TableRows): string {
  const hash = createHash("sha256");
  for (const table of INSERT_ORDER) {
    if (NOT_OF_THE_RECORD.has(table)) continue;
    const described = (rows[table] ?? []).map(
      (row) => `${rowKey(table, row)}${canonical(content(row))}`,
    );
    if (described.length) hash.update(`${table}${described.sort().join()}`);
  }
  return `${VERSION}:${hash.digest("base64url").slice(0, 22)}`;
}

/**
 * Leaves out what is empty, so that a column that a later release adds changes
 * no digest while it has its default.
 */
function content(row: Row): Row {
  return Object.fromEntries(
    Object.entries(row).filter(
      ([column, value]) => !UNRECORDED.has(column) && !isEmpty(value),
    ),
  );
}

function isEmpty(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === "" ||
    value === false ||
    value === 0 ||
    (Array.isArray(value) && value.length === 0)
  );
}
