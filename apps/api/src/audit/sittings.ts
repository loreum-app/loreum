import type { LedgerEntry } from "../../generated/prisma/client";
import type { LedgerModel } from "./record-snapshot";

/*
 * A sitting is one history entry that repeated automatic saves of a record's
 * text extend, so that writing for an hour adds one entry and not hundreds.
 * The entry keeps the state from before its first save; each later save moves
 * the state it left.
 */

const MINUTE = 60_000;

/** A sitting ends when nothing was saved for this long. */
export const SITTING_IDLE_MS = 30 * MINUTE;
/** A sitting takes no save this long after its first. */
export const SITTING_MAX_MS = 4 * 60 * MINUTE;

/** The records whose texts are saved automatically. */
const SITTING_MODELS: ReadonlySet<LedgerModel> = new Set([
  "Entity",
  "LoreArticle",
  "Plotline",
  "Scene",
  "Work",
]);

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
