import type { HistoryEntry } from "@loreum/types";

/**
 * The entry that the undo dialog shows, after the list was read again. Null
 * closes the dialog: the entry is undone, or it was being undone and has left
 * the page, so the list says no more about it. An entry that the list never
 * held, such as a record of an import, stays as it is.
 */
export function previewedAfter(
  shown: HistoryEntry | null,
  listed: readonly HistoryEntry[],
): HistoryEntry | null {
  if (!shown) return null;
  const now = listed.find(({ id }) => id === shown.id);
  if (!now) return shown.undoing ? null : shown;
  return now.undoneByEntryId === null ? now : null;
}
