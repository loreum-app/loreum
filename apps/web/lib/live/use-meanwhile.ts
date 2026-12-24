"use client";

import { useCallback, useMemo, useState } from "react";
import { sameValues } from "@/lib/drafts";
import { readableText, type SectionedText } from "@/lib/text-sections";
import { mergeEdits, withValueAt } from "./merge-edits";

/** How a form names its values when someone else changed one too. */
export interface ConflictWords {
  /**
   * What a value is called, by its path in the form's values: "Summary". A
   * row of a list gets the row, to name it by. A form with a single value has
   * the empty path.
   */
  label: (path: string[], value: unknown) => string;
  /** A value as text, or undefined to show it as it is. */
  show?: (path: string[], value: unknown) => string | undefined;
  /** The objects that merge key by key (see mergeEdits). */
  keyed?: readonly string[];
}

/** A value both people changed, for the person to decide. */
export interface OpenConflict {
  key: string;
  label: string;
  mine: string;
  theirs: string;
  keepMine: () => void;
  useTheirs: () => void;
}

/**
 * Merges a form with what someone else saved while it was open. Before saving,
 * `settle` gives the values to save, or null when the person has to decide
 * first; `conflicts` then lists what to decide until each is. A caller that
 * has just read newer values than `stored` passes them to `settle`.
 */
export function useMeanwhile<T>({
  live,
  opened,
  values,
  stored,
  words,
  change,
}: {
  /** False where pages don't stay up to date; the form saves as it is. */
  live: boolean;
  /** The values the form counts its changes from. */
  opened: T;
  values: T;
  /** The values as stored now. */
  stored: T;
  words: ConflictWords;
  /** Replaces the form's values and what its changes count from. */
  change: (values: T, opened: T) => void;
}): {
  conflicts: OpenConflict[];
  settle: (storedNow?: T) => { values: T } | null;
  /** Forgets that there was something to decide, as the form closes. */
  reset: () => void;
} {
  const [asking, setAsking] = useState(false);
  const { keyed } = words;
  const open = useMemo(
    () =>
      live && asking ? mergeEdits(opened, values, stored, keyed).conflicts : [],
    [live, asking, opened, values, stored, keyed],
  );

  const conflicts = open.map(({ path, mine, theirs }): OpenConflict => {
    const text = (value: unknown) =>
      words.show?.(path, value) ?? conflictText(value);
    const agree = withValueAt(opened, path, theirs);
    return {
      key: path.join("."),
      label: words.label(path, mine ?? theirs),
      mine: text(mine),
      theirs: text(theirs),
      keepMine: () => change(values, agree),
      useTheirs: () => change(withValueAt(values, path, theirs), agree),
    };
  });

  const settle = (storedNow = stored) => {
    if (!live || sameValues(opened, storedNow)) return { values };
    const merge = mergeEdits(opened, values, storedNow, keyed);
    if (merge.conflicts.length === 0) return { values: merge.merged };
    change(merge.merged, merge.base);
    setAsking(true);
    return null;
  };

  const reset = useCallback(() => setAsking(false), []);

  return { conflicts, settle, reset };
}

function isSectionedText(value: object): value is SectionedText {
  return "text" in value && "opened" in value && "sections" in value;
}

/** A value of a form as text. */
export function conflictText(value: unknown): string {
  if (value === undefined) return "Removed";
  if (value === null || value === "") return "Empty";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value !== "object") return String(value);
  if (isSectionedText(value))
    return readableText(value.text, value.sections ?? []) || "Empty";
  const parts = (Array.isArray(value) ? value : Object.values(value))
    .filter((part) => part !== null && part !== undefined && part !== "")
    .map(conflictText);
  return parts.join(", ") || "Empty";
}

/** Names each value by its path, with dots between its parts. */
export function labelled(
  labels: Record<string, string>,
): Pick<ConflictWords, "label"> {
  return { label: (path) => labels[path.join(".")] ?? path.at(-1) ?? "Value" };
}

/** Labels a form's values by their names; the rest is as in ConflictWords. */
export function wordsOf(
  labels: Record<string, string>,
  show: Record<string, (value: unknown) => string | undefined> = {},
): ConflictWords {
  return {
    ...labelled(labels),
    show: (path, value) => show[path.join(".")]?.(value),
  };
}

/** The value of "Who knows this?" that a form saves with the record. */
export function secretText(value: unknown): string {
  return value === true ? "Secret" : "Everyone";
}
