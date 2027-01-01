"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { manuscriptDraftRecords, SCENE_DRAFT_PREFIX } from "./manuscript-draft";

/*
 * Unsaved editor values kept in this browser's localStorage, so they survive
 * a reload, closing the tab, and a navigation that remounts the page, such as
 * the one that follows renaming a record. Editors key their drafts by stable
 * ids, never slugs, so a rename does not orphan them. Every draft of a
 * project's records carries the project's id, in its key or (for manuscript
 * drafts) its value, so deleting the project finds it.
 *
 * A stored draft always holds unsaved changes: an editor removes its draft
 * once its values match the saved ones again, and deleting a record removes
 * the drafts of what the delete removed (clearRecordDrafts). The sign-out
 * warning counts drafts on that basis.
 *
 * Storage can be unavailable (private windows, blocked site data); every
 * access is guarded, and editors keep working without it.
 */

// The prefix predates drafts outside record sections. It is kept so that
// drafts stored by earlier versions are still found.
const STORAGE_PREFIX = "loreum:section-draft:";

/** A draft key from stable ids and names, such as a record id and a form. */
export function draftKey(...parts: string[]): string {
  return parts.join("/");
}

function readStored(key: string, part: "values" | "opened"): unknown {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + key);
    if (raw === null) return undefined;
    const parsed: unknown = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed[part] : undefined;
  } catch {
    return undefined;
  }
}

export function readDraft(key: string): unknown {
  return readStored(key, "values");
}

/**
 * The stored values that a draft was typed over, or undefined when it was
 * kept without them. What differs from them now, someone else changed.
 */
export function readDraftOpened(key: string): unknown {
  return readStored(key, "opened");
}

export function writeDraft(
  key: string,
  values: unknown,
  opened?: unknown,
): void {
  try {
    window.localStorage.setItem(
      STORAGE_PREFIX + key,
      JSON.stringify({ values, opened, at: new Date().toISOString() }),
    );
  } catch {
    // Storage full or blocked: the open editor still holds the values.
  }
}

export function clearDraft(key: string): void {
  try {
    window.localStorage.removeItem(STORAGE_PREFIX + key);
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

function isDraftKey(key: string | null): key is string {
  return (
    key !== null &&
    (key.startsWith(STORAGE_PREFIX) || key.startsWith(SCENE_DRAFT_PREFIX))
  );
}

/** The storage keys of every draft this browser keeps. */
function draftStorageKeys(): string[] {
  const storage = window.localStorage;
  return Array.from({ length: storage.length }, (_, i) =>
    storage.key(i),
  ).filter(isDraftKey);
}

/**
 * How many drafts this browser keeps: editor drafts and manuscript drafts.
 * Each holds unsaved changes (see the top of this file), so each is a place
 * with unsaved changes. Zero when storage is blocked.
 */
export function countDrafts(): number {
  try {
    return draftStorageKeys().length;
  } catch {
    return 0;
  }
}

/**
 * Removes every draft this browser keeps: editor drafts and manuscript
 * drafts. Signing out calls it, so unsaved text (secret sections included)
 * does not stay in the browser for the next person who uses it.
 */
export function clearAllDrafts(): void {
  try {
    for (const key of draftStorageKeys()) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

/** The ids of the records a stored draft belongs to. */
function draftRecords(storageKey: string): string[] {
  if (storageKey.startsWith(STORAGE_PREFIX)) {
    return storageKey.slice(STORAGE_PREFIX.length).split("/");
  }
  return manuscriptDraftRecords(storageKey);
}

/**
 * Removes the drafts of these records: every editor draft whose key holds
 * one of the ids, and the manuscript drafts of these scenes or projects.
 * Callers pass the ids of every record a delete removes that has drafts of
 * its own, such as the scenes of a deleted chapter.
 */
export function clearRecordDrafts(recordIds: readonly string[]): void {
  const deleted = new Set(recordIds);
  try {
    for (const key of draftStorageKeys()) {
      if (draftRecords(key).some((id) => deleted.has(id))) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

/**
 * Moves a draft stored under an earlier key format to `key`, when `key` has
 * no draft of its own: the first stored key that `isEarlierKey` accepts is
 * moved, and the rest are left alone.
 */
export function adoptDraft(
  key: string,
  isEarlierKey: (storedKey: string) => boolean,
): void {
  try {
    const storage = window.localStorage;
    if (storage.getItem(STORAGE_PREFIX + key) !== null) return;
    for (let i = 0; i < storage.length; i++) {
      const stored = storage.key(i);
      if (!stored?.startsWith(STORAGE_PREFIX)) continue;
      if (!isEarlierKey(stored.slice(STORAGE_PREFIX.length))) continue;
      const raw = storage.getItem(stored);
      if (raw === null) return;
      storage.setItem(STORAGE_PREFIX + key, raw);
      storage.removeItem(stored);
      return;
    }
  } catch {
    // Storage blocked: there is nothing to adopt.
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Whether a stored draft has the structure of the editor's values, so a
 * draft written by an older form is dropped instead of reaching the inputs.
 * Values typed as unknown (custom field values) are checked only for being
 * present; the API validates them on save.
 */
export function matchesShape<T>(
  template: T,
  candidate: unknown,
): candidate is T {
  if (Array.isArray(template)) return Array.isArray(candidate);
  if (isPlainObject(template)) {
    if (!isPlainObject(candidate)) return false;
    return Object.entries(template).every(
      ([key, value]) =>
        value === null ||
        value === undefined ||
        (key in candidate && matchesShape(value, candidate[key])),
    );
  }
  if (template === null || template === undefined) return true;
  return typeof candidate === typeof template;
}

export function sameValues(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Whether a draft holds no changes to the saved values. Editors that compare
 * normalized values to decide what is unsaved (trimmed text, say) pass their
 * own comparison, so a draft they would not store is not restored either.
 */
export type Unchanged<T> = (draft: T, saved: T) => boolean;

/**
 * The draft stored under `key` when it has the shape of `saved` and differs
 * from it; otherwise undefined, and a stored draft that cannot be used is
 * removed.
 */
export function restoreDraft<T>(
  key: string,
  saved: T,
  unchanged: Unchanged<T> = sameValues,
): T | undefined {
  const draft = readDraft(key);
  if (draft === undefined) return undefined;
  if (matchesShape(saved, draft) && !unchanged(draft, saved)) return draft;
  clearDraft(key);
  return undefined;
}

/**
 * restoreDraft for an editor that shows one record of several, such as a
 * form that edits any chapter of a work: `savedFor` returns the saved values
 * of the record the stored draft is for, or undefined when that record is
 * gone, which drops the draft.
 */
export function restoreDraftOf<T>(
  key: string,
  savedFor: (draft: Record<string, unknown>) => T | undefined,
  /** Gives a draft kept by an earlier version of the form today's shape. */
  upgrade: (draft: Record<string, unknown>) => unknown = (draft) => draft,
): T | undefined {
  const kept = readDraft(key);
  if (kept === undefined) return undefined;
  const draft = isPlainObject(kept) ? upgrade(kept) : kept;
  const saved = isPlainObject(draft) ? savedFor(draft) : undefined;
  if (
    saved !== undefined &&
    matchesShape(saved, draft) &&
    !sameValues(draft, saved)
  ) {
    return draft;
  }
  clearDraft(key);
  return undefined;
}

/**
 * Stores an editor's values under `key` while `dirty` is true, and removes
 * them when it turns false: on save, on Cancel, or on Discard. A null key
 * stores nothing, for an editor with nothing to key its draft by yet.
 *
 * The editor restores a draft itself with restoreDraft, when it first has
 * its saved values. Unmounting leaves the draft stored, which is what lets it
 * outlive a navigation.
 */
export function useStoredDraft(
  key: string | null,
  values: unknown,
  dirty: boolean,
  /** What the values count their changes from, kept with them (see lib/live). */
  opened?: unknown,
): void {
  // The key whose draft this editor wrote, so that turning clean removes
  // only a draft it stored and never one it has yet to restore.
  const stored = useRef<string | null>(null);
  useEffect(() => {
    if (key === null) return;
    if (dirty) {
      writeDraft(key, values, opened);
      stored.current = key;
    } else if (stored.current === key) {
      clearDraft(key);
      stored.current = null;
    }
  }, [key, values, dirty, opened]);
}

/**
 * Whether the editor is showing values restored from a draft, for the
 * RestoredDraftNote. Call `markRestored` when restoring one; the flag turns
 * false once the editor has no unsaved changes (saved, cancelled, discarded,
 * or edited back), so later edits do not read as restored.
 */
export function useRestoredDraft(
  dirty: boolean,
  initiallyRestored = false,
): [restored: boolean, markRestored: () => void] {
  const [restored, setRestored] = useState(initiallyRestored);
  // Adjusting state while rendering, as React documents for state derived
  // from props: no effect, so the note never shows for a clean editor.
  if (restored && !dirty) setRestored(false);
  const markRestored = useCallback(() => setRestored(true), []);
  return [restored, markRestored];
}
