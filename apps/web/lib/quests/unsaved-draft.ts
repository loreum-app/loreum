import { clearDraft, readDraft, writeDraft } from "@/lib/drafts";
import { isUnsavedChanges, type UnsavedChange } from "./change-queue";

/** For someone who can't edit: finds nothing, and leaves what is kept. */
export const NO_DRAFT = { found: [], write: () => undefined };

/**
 * One editor's part of the unsaved changes this browser keeps for a record.
 * The record can be open in two tabs, or its page left and opened again
 * before a save finishes, so an editor replaces only the changes it found or
 * wrote itself.
 */
export function openUnsavedDraft<Change>(
  key: string,
  isChange: (change: unknown) => change is Change,
) {
  const read = (): UnsavedChange<Change>[] => {
    const stored = readDraft(key);
    return isUnsavedChanges(stored, isChange) ? stored : [];
  };
  const textOf = ({ change }: UnsavedChange<Change>) => JSON.stringify(change);

  const found = read();
  // What is stored in another format can't be used.
  if (found.length === 0) clearDraft(key);
  let own = found.map(textOf);

  return {
    /** The changes kept when the editor opened. */
    found,
    /** Keeps these changes in place of the editor's earlier ones. */
    write: (changes: UnsavedChange<Change>[]) => {
      if (own.length === 0 && changes.length === 0) return;
      const next = changes.map(textOf);
      const replaced = new Set([...own, ...next]);
      const kept = [
        ...read().filter((entry) => !replaced.has(textOf(entry))),
        ...changes,
      ];
      own = next;
      if (kept.length > 0) writeDraft(key, kept);
      else clearDraft(key);
    },
  };
}
