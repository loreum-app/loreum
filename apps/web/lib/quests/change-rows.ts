import { factNameKey } from "@loreum/references";

/*
 * What a change to a quest or a conversation does to its rows (cards, paths,
 * lines, and the record's own details). It answers what a change that wasn't
 * saved can still do, once the record is known again.
 */

/** The fields a change sends for one row. */
export type RowInput = { id: string } & object;

/** The id under which a record's own fields count as a row. */
export const DETAILS_ROW = "details";

/** How the changes of one kind of record are made of rows. */
export interface ChangeRows<Saved, Change> {
  /**
   * The change with each row's input replaced, and without the rows given
   * null and the deletions refused. Null when nothing is left.
   */
  rewrite: (
    change: Change,
    onInput: (input: RowInput) => RowInput | null,
    keepsDeletion: (id: string) => boolean,
  ) => Change | null;
  /** Whether an input creates its row. */
  creates: (input: RowInput) => boolean;
  /** A saved row's fields, named as a change names them. */
  savedRow: (saved: Saved, id: string) => object | undefined;
  /** The other rows an input refers to. */
  refersTo: (input: RowInput) => (string | null | undefined)[];
  /**
   * Fields that say more about another field of the same input, each with
   * that field. They are kept and dropped together with it.
   */
  goesWith?: Readonly<Record<string, string>>;
}

/** Rewrites a list of inputs, for `rewrite`. */
export function rewriteInputs<T extends RowInput>(
  inputs: readonly T[] | undefined,
  onInput: (input: RowInput) => RowInput | null,
): T[] {
  return (inputs ?? []).flatMap((input) => {
    const next = onInput(input);
    // An input only ever loses fields, and all but its id are optional.
    return next ? [next as T] : [];
  });
}

/** Rewrites a record's own fields, for `rewrite`. */
export function rewriteDetails<T extends object>(
  details: T,
  onInput: (input: RowInput) => RowInput | null,
): T | null {
  const next = onInput({ ...details, id: DETAILS_ROW });
  if (!next) return null;
  const fields: Partial<RowInput> = { ...next };
  delete fields.id;
  return fields as T;
}

/** The input without some of its fields, or null when only its id is left. */
function withoutFields(
  input: RowInput,
  drops: (field: string, value: unknown) => boolean,
): RowInput | null {
  const kept = Object.entries(input).filter(
    ([field, value]) => field !== "id" && !drops(field, value),
  );
  return kept.length > 0 ? { ...Object.fromEntries(kept), id: input.id } : null;
}

/**
 * A value as the API stores it: text trimmed, with empty text as none, and a
 * list of ids or phrases without empty or repeated ones, whose order means
 * nothing. Outcomes are applied in order, so a list of those keeps it.
 */
function asStored(value: unknown): unknown {
  if (typeof value === "string") return value.trim() || null;
  if (!Array.isArray(value)) return value ?? null;
  if (value.some(isObject)) {
    return value.map((item) => Object.entries(item).sort(byField));
  }
  const byKey = new Map<string, string>();
  for (const text of value as string[]) {
    const key = factNameKey(text);
    if (key && !byKey.has(key)) byKey.set(key, text.trim());
  }
  return [...byKey.values()].sort();
}

const byField = ([a]: [string, unknown], [b]: [string, unknown]) =>
  a < b ? -1 : a > b ? 1 : 0;

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(asStored(a)) === JSON.stringify(asStored(b));
}

/** Lists what a change does, without changing it. */
function partsOf<Saved, Change>(
  rows: ChangeRows<Saved, Change>,
  change: Change,
): { inputs: RowInput[]; deletions: string[] } {
  const inputs: RowInput[] = [];
  const deletions: string[] = [];
  rows.rewrite(
    change,
    (input) => {
      inputs.push(input);
      return input;
    },
    (id) => {
      deletions.push(id);
      return true;
    },
  );
  return { inputs, deletions };
}

/** The ids of the rows a change creates. */
export function createdBy<Saved, Change>(
  rows: ChangeRows<Saved, Change>,
  change: Change,
): string[] {
  return partsOf(rows, change)
    .inputs.filter(rows.creates)
    .map((input) => input.id);
}

/** Whether a change edits, refers to, or deletes one of these rows. */
export function usesAny<Saved, Change>(
  rows: ChangeRows<Saved, Change>,
  change: Change,
  ids: ReadonlySet<string>,
): boolean {
  const { inputs, deletions } = partsOf(rows, change);
  return (
    deletions.some((id) => ids.has(id)) ||
    inputs.some((input) =>
      [input.id, ...rows.refersTo(input)].some(
        (id) => id != null && ids.has(id),
      ),
    )
  );
}

/** Whether a change edits or refers to a row that doesn't exist. */
export function usesMissing<Saved, Change>(
  rows: ChangeRows<Saved, Change>,
  change: Change,
  saved: Saved,
): boolean {
  const { inputs } = partsOf(rows, change);
  const created = new Set(inputs.filter(rows.creates).map((input) => input.id));
  return inputs.some((input) =>
    [input.id, ...rows.refersTo(input)].some(
      (id) =>
        id != null &&
        !created.has(id) &&
        rows.savedRow(saved, id) === undefined,
    ),
  );
}

/** What an earlier change still has to say after a newer one. */
export function withoutSuperseded<Saved, Change>(
  rows: ChangeRows<Saved, Change>,
  change: Change,
  newer: Change,
): Change | null {
  const { inputs, deletions } = partsOf(rows, newer);
  const fields = new Map(
    inputs.map((input) => [input.id, new Set(Object.keys(input))]),
  );
  const deleted = new Set(deletions);
  return rows.rewrite(
    change,
    (input) => {
      const uses = [input.id, ...rows.refersTo(input)];
      if (uses.some((id) => id != null && deleted.has(id))) return null;
      // A row's creation stays whole; its other fields are still needed.
      if (rows.creates(input)) return input;
      const replaced = fields.get(input.id);
      return replaced
        ? withoutFields(
            input,
            (field) =>
              replaced.has(field) || replaced.has(rows.goesWith?.[field] ?? ""),
          )
        : input;
    },
    (id) => !deleted.has(id),
  );
}

/**
 * What a change still has to do to the saved record, or null when the record
 * already has it. A change is saved whole, so one whose new row exists was
 * saved, whatever happened to its rows since.
 */
export function remaining<Saved, Change>(
  rows: ChangeRows<Saved, Change>,
  change: Change,
  saved: Saved,
): Change | null {
  if (createdBy(rows, change).some((id) => rows.savedRow(saved, id))) {
    return null;
  }
  return rows.rewrite(
    change,
    (input) => {
      const row = rows.savedRow(saved, input.id);
      if (!row) return input;
      const values = new Map<string, unknown>(Object.entries(row));
      const given = new Map<string, unknown>(Object.entries(input));
      const done = (field: string) =>
        sameValue(given.get(field), values.get(field));
      return withoutFields(input, (field) => {
        const main = rows.goesWith?.[field];
        const needed = main !== undefined && given.has(main) && !done(main);
        return done(field) && !needed;
      });
    },
    (id) => rows.savedRow(saved, id) !== undefined,
  );
}

/* Checks of stored drafts, which an older version may have written. */

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isInputList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every((input) => isObject(input) && typeof input.id === "string")
  );
}

export function isIdList(value: unknown): boolean {
  return Array.isArray(value) && value.every((id) => typeof id === "string");
}
