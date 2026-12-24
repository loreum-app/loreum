import { useState } from "react";
import { matchesShape, readDraftOpened } from "@/lib/drafts";
import { expectedFor, isChangedMeanwhile, useLiveUpdates } from "./live-page";
import {
  useMeanwhile,
  type ConflictWords,
  type OpenConflict,
} from "./use-meanwhile";

/** How often a save starts again because the record changed under it. */
export const SAVE_RETRIES = 3;

interface RecordFormOptions<T, R extends object> {
  /** The record as the page has it, or null while the form isn't open. */
  record: R | null;
  /** Reads the record again, after someone else changed it. */
  read: (record: R) => Promise<R>;
  /** The form's values for a record. */
  valuesOf: (record: R) => T;
  values: T;
  setValues: (values: T) => void;
  words: ConflictWords;
  /**
   * What a field of the update is called in the record, where the two names
   * differ, or null for one that the record doesn't show.
   */
  names?: Record<string, string | null>;
  /** Where the form keeps its draft, if one was restored as it mounted. */
  draftKey?: string;
}

/** What a form's save sends, over a record as it was last read. */
interface FormSave<T, R> {
  /** The form's values, merged with what someone else saved meanwhile. */
  values: T;
  record: R;
  /** Adds the values that the update replaces, for the server to check. */
  checked: (update: object) => object;
}

export interface RecordForm<T, R> {
  /** Whether saves are checked and merged. */
  live: boolean;
  /**
   * The values the form counts its changes from. Without live updates, those
   * of the record.
   */
  opened: T | null;
  /** The record as last read. */
  current: R | null;
  /** What someone else changed too, to be decided before the form can save. */
  conflicts: OpenConflict[];
  /**
   * Starts counting changes from a record's values, as the form opens on it,
   * or from those a restored draft was opened with.
   */
  begin: (record: R, draftKey?: string) => void;
  /**
   * Saves with `send`. False when the person has to decide about a conflict
   * first; rejects with the error when the save fails.
   */
  save: (send: (save: FormSave<T, R>) => Promise<unknown>) => Promise<boolean>;
}

/**
 * The save of a dialog or form that edits one record outside a page's
 * sections (see useSectionEdit for those). When someone else changed the
 * record since the form opened, the save merges with their values, and first
 * asks about those that both changed.
 */
export function useRecordForm<T, R extends object>({
  record,
  read,
  valuesOf,
  values,
  setValues,
  words,
  names,
  draftKey,
}: RecordFormOptions<T, R>): RecordForm<T, R> {
  const live = useLiveUpdates();
  const openedWith = (of: R, key?: string): { values: T } => {
    const from = valuesOf(of);
    const kept = key === undefined ? undefined : readDraftOpened(key);
    return { values: matchesShape(from, kept) ? kept : from };
  };
  const [begun, setBegun] = useState(() =>
    live && record ? openedWith(record, draftKey) : null,
  );
  // Read by a save, and newer than the page's until that is another one.
  const [newer, setNewer] = useState<{ over: R; record: R } | null>(null);
  const current =
    newer !== null && newer.over === record ? newer.record : record;
  const stored = current && valuesOf(current);
  const opened = (live ? begun?.values : undefined) ?? stored;

  const { conflicts, settle, reset } = useMeanwhile<T | null>({
    live: live && record !== null,
    opened,
    values,
    stored,
    words,
    change: (next, from) => {
      setValues(next!);
      setBegun({ values: from! });
    },
  });

  const begin = (of: R, key?: string) => {
    setBegun(openedWith(of, key));
    reset();
  };

  const save = async (
    send: (save: FormSave<T, R>) => Promise<unknown>,
  ): Promise<boolean> => {
    if (record === null || current === null) return false;
    let over = current;
    for (let tries = 0; ; tries += 1) {
      const settled = settle(valuesOf(over));
      if (settled === null) return false;
      const checkedOver = over;
      try {
        await send({
          values: settled.values!,
          record: over,
          checked: (update) =>
            live
              ? {
                  ...update,
                  ...expectedFor(
                    update as Record<string, unknown>,
                    checkedOver as Record<string, unknown>,
                    names,
                  ),
                }
              : update,
        });
        return true;
      } catch (error) {
        if (!isChangedMeanwhile(error) || tries >= SAVE_RETRIES) throw error;
        over = await read(over);
        setNewer({ over: record, record: over });
      }
    }
  };

  return { live, opened, current, conflicts, begin, save };
}
