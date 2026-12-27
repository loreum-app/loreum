import { sameValues } from "@/lib/drafts";
import type { SectionedText } from "@/lib/text-sections";

/*
 * What a form saves when someone else changed the record while it was open:
 * their changes where the person changed nothing, and the person's own
 * changes elsewhere. A value both changed is a conflict, which the person
 * decides.
 */

/** A value that both changed. */
export interface Conflict {
  /** Where the value is in the form's values: a field, a row, or a key. */
  path: string[];
  /** Undefined for a row or a key that this side removed. */
  mine: unknown;
  theirs: unknown;
}

export interface MergedEdits<T> {
  /** For a conflict it holds the person's own value. */
  merged: T;
  /**
   * What `merged` counts as edited from: the stored values, except that a
   * conflict keeps the value the form opened with. Merging again from here
   * finds the same conflicts and no others.
   */
  base: T;
  conflicts: Conflict[];
}

type Json = Record<string, unknown>;

/** A row of a list form, such as one other name. */
type Row = Json & { rowId: string };

function isObject(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isRows(value: unknown): value is Row[] {
  return (
    Array.isArray(value) &&
    value.every((row) => isObject(row) && typeof row.rowId === "string")
  );
}

export function isSectionedText(value: unknown): value is SectionedText {
  return (
    isObject(value) &&
    "text" in value &&
    "opened" in value &&
    "sections" in value
  );
}

/**
 * Whether two values are the same to the person. A text with secret sections
 * also carries what its form opened with, and how many people each section is
 * shared with, which aren't edits of it.
 */
function same(a: unknown, b: unknown): boolean {
  return sameValues(edited(a), edited(b));
}

function edited(value: unknown): unknown {
  if (!isObject(value)) return value;
  if (isSectionedText(value)) {
    const { text, sections } = value;
    return { text, sections: sections?.map(({ id, body }) => ({ id, body })) };
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, part]) => [key, edited(part)]),
  );
}

function isWords(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((word) => typeof word === "string")
  );
}

/** Null when both people reordered the words, and differently. */
function mergeWords(o: string[], m: string[], s: string[]): string[] | null {
  const reordered = (list: string[]) =>
    !same(
      list.filter((word) => o.includes(word)),
      o.filter((word) => list.includes(word)),
    );
  if (reordered(m) && reordered(s)) return null;
  // The order comes from whoever changed it.
  const [first, second] = reordered(m) ? [m, s] : [s, m];
  return [
    ...first.filter((word) => second.includes(word) || !o.includes(word)),
    ...second.filter((word) => !o.includes(word) && !first.includes(word)),
  ];
}

/**
 * Merges a form's values with what is stored now.
 *
 * - Fields merge each on their own, and so do the keys of an object that is
 *   named in `keyed`, such as custom field values. Any other object is one
 *   value: half of one person's amount and half of another's would be a
 *   value that nobody chose. So is a text with its secret sections, whose
 *   places are marked in the text.
 * - A list of rows with a `rowId` merges row by row.
 * - A list of words, such as tags, takes what each person added and removed.
 *   It conflicts only when both put its words in another order.
 */
export function mergeEdits<T>(
  opened: T,
  mine: T,
  stored: T,
  keyed: readonly string[] = [],
): MergedEdits<T> {
  const conflicts: Conflict[] = [];

  const merge = (
    path: string[],
    o: unknown,
    m: unknown,
    s: unknown,
  ): { merged: unknown; base: unknown } => {
    if (same(m, o) || same(m, s)) return { merged: s, base: s };
    if (same(s, o)) return { merged: m, base: s };
    const byKey =
      (path.length === 0 && !isSectionedText(o)) ||
      keyed.includes(path.join("."));
    if (byKey && isObject(o) && isObject(m) && isObject(s))
      return mergeKeys(path, o, m, s);
    if (isRows(o) && isRows(m) && isRows(s)) return mergeRows(path, o, m, s);
    if (isWords(o) && isWords(m) && isWords(s)) {
      const merged = mergeWords(o, m, s);
      if (merged) return { merged, base: s };
    }
    conflicts.push({ path, mine: m, theirs: s });
    return { merged: m, base: o };
  };

  const mergeKeys = (path: string[], o: Json, m: Json, s: Json) => {
    const merged: Json = {};
    const base: Json = {};
    for (const key of new Set([...Object.keys(s), ...Object.keys(m)])) {
      const value = merge([...path, key], o[key], m[key], s[key]);
      if (value.merged !== undefined) merged[key] = value.merged;
      if (value.base !== undefined) base[key] = value.base;
    }
    return { merged, base };
  };

  // Stored rows keep their order, and the person's new rows come last.
  const mergeRows = (path: string[], o: Row[], m: Row[], s: Row[]) => {
    const find = (rows: Row[], id: string) =>
      rows.find((row) => row.rowId === id);
    const merged: unknown[] = [];
    const base: unknown[] = [];
    for (const id of new Set([...s, ...m].map((row) => row.rowId))) {
      const value = merge([...path, id], find(o, id), find(m, id), find(s, id));
      if (value.merged !== undefined) merged.push(value.merged);
      if (value.base !== undefined) base.push(value.base);
    }
    return { merged, base };
  };

  const { merged, base } = merge([], opened, mine, stored);
  return { merged: merged as T, base: base as T, conflicts };
}

/** `values` with the value at a conflict's path replaced, or removed. */
export function withValueAt<T>(values: T, path: string[], value: unknown): T {
  const [key, ...rest] = path;
  if (key === undefined) return value as T;
  if (Array.isArray(values)) {
    const rows = values as Row[];
    const at = rows.findIndex((row) => row.rowId === key);
    const next = withValueAt(rows[at], rest, value);
    if (next === undefined) return rows.filter((_, i) => i !== at) as T;
    return (
      at === -1
        ? [...rows, next]
        : rows.map((row, i) => (i === at ? next : row))
    ) as T;
  }
  const { [key]: current, ...others } = values as Json;
  const next = withValueAt(current, rest, value);
  if (next === undefined) return others as T;
  // Spread first, so that the keys keep their order: forms compare their
  // values as JSON.
  return { ...(values as Json), [key]: next } as T;
}
