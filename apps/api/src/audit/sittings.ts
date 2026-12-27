import type { LedgerEntry } from "../../generated/prisma/client";
import type { LedgerModel } from "./record-snapshot";

/*
 * A sitting is one history entry that repeated automatic saves of a record's
 * text extend, so that writing for an hour adds a few entries and not hundreds.
 * The entry keeps the state from before its first save; each later save moves
 * the state it left.
 */

const MINUTE = 60_000;

/** A sitting ends when nothing was saved for this long. */
export const SITTING_IDLE_MS = 5 * MINUTE;
/** A sitting takes no save this long after its first. */
export const SITTING_MAX_MS = 15 * MINUTE;
/** Fewer characters than this are typed again sooner than restored. */
const LARGE_REMOVAL = 200;

/** The records whose texts are saved automatically. */
const SITTING_MODELS: ReadonlySet<LedgerModel> = new Set([
  "Entity",
  "LoreArticle",
  "Plotline",
  "Scene",
  "Work",
]);

/**
 * Whether a save took away more than half of one of the record's texts. Such
 * a save starts a new entry, so that the text from just before it can be
 * restored.
 */
export function removesMostOfAText(before: unknown, after: unknown): boolean {
  if (typeof before === "string") {
    const left = typeof after === "string" ? after.length : 0;
    const removed = before.length - left;
    return removed >= LARGE_REMOVAL && removed > left;
  }
  if (typeof before !== "object" || before === null) return false;
  const values = (after ?? {}) as Record<string, unknown>;
  return Object.entries(before).some(([key, value]) =>
    removesMostOfAText(value, values[key]),
  );
}

export function canHaveSittings(model: LedgerModel): boolean {
  return SITTING_MODELS.has(model);
}

/** Whether a save made at `now` may still extend the entry. */
export function isOpenSitting(
  entry: Pick<
    LedgerEntry,
    "operation" | "undoneByEntryId" | "sittingOpenedAt" | "lastChangedAt"
  >,
  now: Date,
): boolean {
  const { sittingOpenedAt, lastChangedAt } = entry;
  return (
    entry.operation === "UPDATE" &&
    entry.undoneByEntryId === null &&
    sittingOpenedAt !== null &&
    lastChangedAt !== null &&
    now.getTime() - lastChangedAt.getTime() <= SITTING_IDLE_MS &&
    now.getTime() - sittingOpenedAt.getTime() <= SITTING_MAX_MS
  );
}
