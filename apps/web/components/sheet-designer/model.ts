import type {
  FieldDefinition,
  FieldPlacement,
  FieldType,
  NumberFormat,
  TableColumn,
  TableColumnType,
} from "@loreum/types";
import { checkFormulas, type FormulaCheckOptions } from "@loreum/references";
import { fieldPlacement } from "@/lib/field-values";
import { numberForInput, numberFromInput } from "@/lib/sheet";

/*
 * The designer's working copy of a type's fields: drafts that keep what the
 * author typed (option lists, number boxes) until it is turned back into
 * field definitions to preview, check, and save.
 */

// Mirrors the API's rule for new keys: lowercase letters, digits, single
// underscores. Saved keys are kept as stored, whatever their format.
export const KEY_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

/** The API's limit on a section name. */
export const SECTION_MAX_LENGTH = 60;
/** Most columns a table has. */
export const MAX_COLUMNS = 20;

export const FIELD_TYPES: { value: FieldType; label: string; hint: string }[] =
  [
    { value: "text", label: "Text", hint: "One line, such as a rank or title" },
    {
      value: "textarea",
      label: "Long text",
      hint: "Paragraphs, such as a history",
    },
    {
      value: "number",
      label: "Number",
      hint: "A stat, with a unit, a format, and a range",
    },
    {
      value: "pool",
      label: "Pool",
      hint: "A current value and a maximum, such as hit points",
    },
    { value: "dice", label: "Dice", hint: "An expression such as 2d6+1" },
    {
      value: "calculated",
      label: "Calculated",
      hint: "Worked out from other fields by a formula",
    },
    {
      value: "table",
      label: "Table",
      hint: "Rows with your own columns, such as weapons",
    },
    { value: "boolean", label: "Yes / No", hint: "A checkbox" },
    { value: "select", label: "Select", hint: "One choice from a list" },
    {
      value: "multi_select",
      label: "Multi-select",
      hint: "Any number of choices from a list",
    },
    { value: "date", label: "Date", hint: "A calendar date" },
    { value: "url", label: "URL", hint: "A web address" },
    {
      value: "entity_ref",
      label: "Link",
      hint: "A link to another record in this world",
    },
  ];

export const COLUMN_TYPES: { value: TableColumnType; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "dice", label: "Dice" },
  { value: "select", label: "Select" },
  { value: "multi_select", label: "Multi-select" },
  { value: "boolean", label: "Yes / No" },
  { value: "entity_ref", label: "Link" },
  { value: "calculated", label: "Calculated" },
];

export const NUMBER_FORMATS: { value: NumberFormat; label: string }[] = [
  { value: "plain", label: "Plain" },
  { value: "signed", label: "Signed" },
  { value: "percent", label: "Percent" },
  { value: "target", label: "Roll to beat" },
];

export function typeLabel(type: string): string {
  return (
    FIELD_TYPES.find((t) => t.value === type)?.label ??
    COLUMN_TYPES.find((t) => t.value === type)?.label ??
    type
  );
}

/** One choice of a select field; the id keeps its input steady while typing. */
export interface OptionDraft {
  id: number;
  value: string;
}

/** Number options as typed; a percentage's range is typed as percentages. */
export interface NumberTexts {
  min: string;
  max: string;
  step: string;
  decimals: string;
}

interface DraftBase {
  /** Stable id for React keys and selection. */
  uid: number;
  /** Already stored: its key is fixed, since values are keyed by it. */
  saved: boolean;
  /** For new drafts, whether the key was typed rather than made from the label. */
  keyEdited: boolean;
  options: OptionDraft[];
  numbers: NumberTexts;
}

export interface ColumnDraft extends DraftBase {
  column: TableColumn;
}

export interface FieldDraft extends DraftBase {
  /** The definition as edited; number options and choices are in the texts. */
  field: FieldDefinition;
  columns: ColumnDraft[];
}

let nextUid = 1;
export function newUid(): number {
  return nextUid++;
}

export function newOption(value = ""): OptionDraft {
  return { id: newUid(), value };
}

export function hasOptions(type: string): boolean {
  return type === "select" || type === "multi_select";
}

/** Whether a type reads as a number, so number formats apply. */
export function isNumeric(type: string): boolean {
  return type === "number" || type === "calculated";
}

export function slugifyKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function numberText(
  value: number | undefined,
  format: NumberFormat | undefined,
): string {
  return value === undefined ? "" : String(numberForInput(value, format));
}

function numberTexts(
  options: Pick<
    FieldDefinition,
    "min" | "max" | "step" | "decimals" | "format"
  >,
): NumberTexts {
  return {
    min: numberText(options.min, options.format),
    max: numberText(options.max, options.format),
    step: options.step === undefined ? "" : String(options.step),
    decimals: options.decimals === undefined ? "" : String(options.decimals),
  };
}

export function columnDraft(column: TableColumn, saved: boolean): ColumnDraft {
  return {
    uid: newUid(),
    saved,
    keyEdited: saved,
    column: { ...column },
    options: (column.options ?? []).map((v) => newOption(v)),
    numbers: numberTexts(column),
  };
}

export function fieldDraft(field: FieldDefinition, saved: boolean): FieldDraft {
  return {
    uid: newUid(),
    saved,
    keyEdited: saved,
    field: { ...field },
    options: (field.options ?? []).map((v) => newOption(v)),
    numbers: numberTexts(field),
    columns: (field.columns ?? []).map((c) => columnDraft(c, saved)),
  };
}

/** A new field, placed in the given part of the page and section. */
export function newFieldDraft(
  placement: FieldPlacement,
  section: string | undefined,
): FieldDraft {
  return fieldDraft(
    {
      key: "",
      label: "",
      type: "text",
      ...(placement === "sheet" && { placement }),
      ...(section && { section }),
    },
    false,
  );
}

export function newColumnDraft(): ColumnDraft {
  return columnDraft({ key: "", label: "", type: "text" }, false);
}

/** A typed number, null when blank, or undefined when not a number. */
export function parseNumber(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const n = Number(text.replace("−", "-").replace(/%$/, ""));
  return Number.isFinite(n) ? n : undefined;
}

function optionValues(options: OptionDraft[]): string[] {
  return options.map((o) => o.value.trim()).filter(Boolean);
}

/** The number options of a draft that apply to its type, as stored. */
function numberOptions(
  type: string,
  format: NumberFormat | undefined,
  numbers: NumberTexts,
): Pick<FieldDefinition, "min" | "max" | "step" | "decimals"> {
  const out: Pick<FieldDefinition, "min" | "max" | "step" | "decimals"> = {};
  if (type === "number") {
    const min = parseNumber(numbers.min);
    const max = parseNumber(numbers.max);
    const step = parseNumber(numbers.step);
    if (typeof min === "number") out.min = numberFromInput(min, format);
    if (typeof max === "number") out.max = numberFromInput(max, format);
    if (typeof step === "number") out.step = step;
  }
  if (type === "number" || type === "calculated" || type === "pool") {
    const decimals = parseNumber(numbers.decimals);
    if (typeof decimals === "number") out.decimals = decimals;
  }
  return out;
}

/** A column as saved: only the options that apply to its type. */
export function toColumn(draft: ColumnDraft): TableColumn {
  const { column } = draft;
  const out: TableColumn = {
    key: column.key,
    label: column.label.trim(),
    type: column.type,
  };
  if (hasOptions(column.type)) out.options = optionValues(draft.options);
  if (column.type === "entity_ref" && column.entityTypeId) {
    out.entityTypeId = column.entityTypeId;
  }
  if (isNumeric(column.type)) {
    if (column.unit?.trim()) out.unit = column.unit.trim();
    if (column.format && column.format !== "plain") out.format = column.format;
    const { min, max, decimals } = numberOptions(
      column.type,
      column.format,
      draft.numbers,
    );
    if (min !== undefined) out.min = min;
    if (max !== undefined) out.max = max;
    if (decimals !== undefined) out.decimals = decimals;
  }
  if (column.type === "calculated") out.formula = column.formula ?? "";
  return out;
}

/**
 * A field as saved. Options that don't apply to the field's type (a unit
 * after switching from number to text, say) are left out, and so are the
 * 0.12 options abilityModifier and signed, which the API no longer takes.
 */
export function toDefinition(draft: FieldDraft): FieldDefinition {
  const { field } = draft;
  const type = field.type;
  const out: FieldDefinition = {
    key: field.key,
    label: field.label.trim(),
    type,
  };
  if (hasOptions(type)) out.options = optionValues(draft.options);
  if (field.required && type !== "calculated" && type !== "table") {
    out.required = true;
  }
  if (field.description?.trim()) out.description = field.description.trim();
  if (field.section?.trim()) out.section = field.section.trim();
  if (isNumeric(type)) {
    if (field.unit?.trim()) out.unit = field.unit.trim();
    if (field.format && field.format !== "plain") out.format = field.format;
    if (field.display === "box") {
      out.display = "box";
      if (field.boxNote) out.boxNote = field.boxNote;
    }
  }
  Object.assign(out, numberOptions(type, field.format, draft.numbers));
  if (type === "pool") {
    if (field.poolStyle && field.poolStyle !== "bar") {
      out.poolStyle = field.poolStyle;
    }
    if (field.maxFormula !== undefined) out.maxFormula = field.maxFormula;
  }
  if (type === "calculated") out.formula = field.formula ?? "";
  if (type === "table") out.columns = draft.columns.map(toColumn);
  if (type === "entity_ref" && field.entityTypeId) {
    out.entityTypeId = field.entityTypeId;
  }
  if (field.kind) out.kind = field.kind;
  // A table is always on the sheet; the summary is the default.
  if (type === "table" || fieldPlacement(field) === "sheet") {
    out.placement = "sheet";
  }
  return out;
}

/** A problem that blocks Save, tied to the field it belongs to. */
export interface DesignProblem {
  /** The field's draft uid, so the problem can select it. */
  uid: number | null;
  message: string;
}

function numberProblems(
  name: string,
  type: string,
  numbers: NumberTexts,
): string | null {
  const min = parseNumber(numbers.min);
  const max = parseNumber(numbers.max);
  const step = parseNumber(numbers.step);
  const decimals = parseNumber(numbers.decimals);
  if (type === "number") {
    if (min === undefined || max === undefined || step === undefined) {
      return `${name} needs numbers for its minimum, maximum, and step.`;
    }
    if (typeof min === "number" && typeof max === "number" && min > max) {
      return `${name} has a minimum greater than its maximum.`;
    }
    if (typeof step === "number" && step <= 0) {
      return `${name} needs a step greater than zero.`;
    }
  }
  if (
    decimals === undefined ||
    (typeof decimals === "number" &&
      (!Number.isInteger(decimals) || decimals < 0 || decimals > 6))
  ) {
    return `${name} needs a whole number of decimals from 0 to 6.`;
  }
  return null;
}

function optionProblems(name: string, options: OptionDraft[]): string | null {
  const values = optionValues(options);
  if (values.length === 0) return `${name} needs at least one option.`;
  const repeated = values.find((v, i) => values.indexOf(v) !== i);
  return repeated ? `${name} has the option "${repeated}" twice.` : null;
}

/**
 * Everything that keeps the drafts from being saved: names, keys, options,
 * number ranges, columns, box notes, and formulas, which are checked with
 * the same code the API uses. Formula problems are named as the checker
 * names them ("Unknown field: cooldwn. Did you mean Cooldown?").
 */
export function designProblems(
  drafts: readonly FieldDraft[],
  options: FormulaCheckOptions = {},
): DesignProblem[] {
  const problems: DesignProblem[] = [];
  const add = (uid: number | null, message: string | null) => {
    if (message) problems.push({ uid, message });
  };
  const fields = drafts.map(toDefinition);
  const byKey = new Map(fields.map((f) => [f.key, f]));

  for (const draft of drafts) {
    const { field } = draft;
    const name = field.label.trim() ? `"${field.label.trim()}"` : "A field";
    if (!field.label.trim()) add(draft.uid, "Every field needs a name.");
    // The key is made from the name, so a field with neither needs only a name.
    if (
      !draft.saved &&
      (field.key || field.label.trim()) &&
      !KEY_PATTERN.test(field.key)
    ) {
      add(
        draft.uid,
        `The key "${field.key}" must be lowercase letters, digits, and single underscores, such as shield_strength.`,
      );
    }
    if (hasOptions(field.type))
      add(draft.uid, optionProblems(name, draft.options));
    add(draft.uid, numberProblems(name, field.type, draft.numbers));
    if (field.type === "calculated" && !field.formula?.trim()) {
      add(draft.uid, `${name} needs a formula.`);
    }
    if (
      field.type === "pool" &&
      field.maxFormula !== undefined &&
      !field.maxFormula.trim()
    ) {
      add(draft.uid, `${name} needs a formula for its maximum.`);
    }
    if (isNumeric(field.type) && field.display === "box" && field.boxNote) {
      const note = byKey.get(field.boxNote);
      if (!note || note.type !== "calculated") {
        add(
          draft.uid,
          `${name} shows a box note that isn't a calculated field.`,
        );
      } else if ((note.kind ?? null) !== (field.kind ?? null)) {
        add(
          draft.uid,
          `${name} shows ${note.label} in its box, which belongs to another kind.`,
        );
      }
    }
    if (field.type === "table") {
      if (draft.columns.length === 0) {
        add(draft.uid, `${name} needs at least one column.`);
      }
      if (draft.columns.length > MAX_COLUMNS) {
        add(draft.uid, `${name} can have at most ${MAX_COLUMNS} columns.`);
      }
      const columnKeys = draft.columns.map((c) => c.column.key);
      if (new Set(columnKeys).size !== columnKeys.length) {
        add(draft.uid, `${name} has two columns with the same key.`);
      }
      for (const column of draft.columns) {
        const columnName = `${field.label.trim() || "A table"} › ${column.column.label.trim() || "a column"}`;
        if (!column.column.label.trim()) {
          add(draft.uid, `Every column of ${name} needs a name.`);
        }
        if (!column.saved && !KEY_PATTERN.test(column.column.key)) {
          add(
            draft.uid,
            `The column key "${column.column.key}" must be lowercase letters, digits, and single underscores.`,
          );
        }
        if (byKey.has(column.column.key)) {
          add(
            draft.uid,
            `${columnName} has the key ${column.column.key}, which a field also uses. Choose another key.`,
          );
        }
        if (hasOptions(column.column.type)) {
          add(draft.uid, optionProblems(columnName, column.options));
        }
        add(
          draft.uid,
          numberProblems(columnName, column.column.type, column.numbers),
        );
        if (
          column.column.type === "calculated" &&
          !column.column.formula?.trim()
        ) {
          add(draft.uid, `${columnName} needs a formula.`);
        }
      }
    }
  }
  const keys = fields.map((f) => f.key);
  if (new Set(keys).size !== keys.length) {
    add(null, "Field keys must be unique.");
  }

  // Formulas that are blank are already reported above.
  for (const problem of checkFormulas(fields, options)) {
    const owner = problem.key.split(".")[0];
    const draft = drafts.find((d) => d.field.key === owner);
    if (problem.message === "The formula is empty.") continue;
    add(draft?.uid ?? null, `${problem.label}: ${problem.message}`);
  }
  return problems;
}

/**
 * The drafts in the order the designer lists them, which is the order they
 * are saved in: the summary's fields, then the sheet's, each grouped by
 * section as the record page groups them.
 */
export function inDisplayOrder(drafts: readonly FieldDraft[]): FieldDraft[] {
  const groups = designerGroups(drafts);
  return groups.flatMap((g) => g.drafts);
}

export interface DesignerGroup {
  placement: FieldPlacement;
  /** Null for fields in no section. */
  section: string | null;
  drafts: FieldDraft[];
}

function draftPlacement(draft: FieldDraft): FieldPlacement {
  return draft.field.type === "table" ? "sheet" : fieldPlacement(draft.field);
}

function draftSection(draft: FieldDraft): string | null {
  return draft.field.section?.trim() || null;
}

/**
 * The drafts grouped as the record page shows them: summary groups, then
 * sheet groups; within each, fields in no section first and then each
 * section in the order its first field appears.
 */
export function designerGroups(drafts: readonly FieldDraft[]): DesignerGroup[] {
  const groups: DesignerGroup[] = [];
  for (const placement of ["summary", "sheet"] as const) {
    const own: DesignerGroup[] = [{ placement, section: null, drafts: [] }];
    for (const draft of drafts) {
      if (draftPlacement(draft) !== placement) continue;
      const section = draftSection(draft);
      let group = own.find((g) => g.section === section);
      if (!group) {
        group = { placement, section, drafts: [] };
        own.push(group);
      }
      group.drafts.push(draft);
    }
    groups.push(...own.filter((g) => g.drafts.length > 0));
  }
  return groups;
}

/**
 * Moves a draft one place up or down within its group, the way the field
 * list shows it. The drafts come back in display order.
 */
export function moveDraft(
  drafts: readonly FieldDraft[],
  uid: number,
  offset: -1 | 1,
): FieldDraft[] {
  const ordered = inDisplayOrder(drafts);
  const from = ordered.findIndex((d) => d.uid === uid);
  const to = from + offset;
  const moving = ordered[from];
  const neighbour = ordered[to];
  if (!moving || !neighbour) return ordered;
  const sameGroup =
    draftPlacement(moving) === draftPlacement(neighbour) &&
    draftSection(moving) === draftSection(neighbour);
  if (!sameGroup) return ordered;
  const next = [...ordered];
  next[from] = neighbour;
  next[to] = moving;
  return next;
}

/**
 * Moves a draft to the place of another in the same group: below it when
 * moving down, above it when moving up, as the drag showed it.
 */
export function moveDraftOver(
  drafts: readonly FieldDraft[],
  uid: number,
  over: number,
): FieldDraft[] {
  const ordered = inDisplayOrder(drafts);
  const from = ordered.findIndex((d) => d.uid === uid);
  const to = ordered.findIndex((d) => d.uid === over);
  const moving = ordered[from];
  const target = ordered[to];
  if (!moving || !target) return ordered;
  if (
    draftPlacement(moving) !== draftPlacement(target) ||
    draftSection(moving) !== draftSection(target)
  ) {
    return ordered;
  }
  const rest = ordered.filter((d) => d.uid !== uid);
  return [...rest.slice(0, to), moving, ...rest.slice(to)];
}

/**
 * Moves a dragged draft before another, into that draft's part of the page
 * and section, or to the end of a group when `before` is null.
 */
export function dropDraft(
  drafts: readonly FieldDraft[],
  uid: number,
  target: {
    before: number | null;
    placement: FieldPlacement;
    section: string | null;
  },
): FieldDraft[] {
  const moving = drafts.find((d) => d.uid === uid);
  if (!moving || moving.uid === target.before) return [...drafts];
  if (moving.field.type === "table" && target.placement === "summary") {
    return [...drafts];
  }
  const moved: FieldDraft = {
    ...moving,
    field: {
      ...moving.field,
      placement: target.placement === "sheet" ? "sheet" : undefined,
      section: target.section ?? undefined,
    },
  };
  const rest = inDisplayOrder(drafts.filter((d) => d.uid !== uid));
  let at = rest.findIndex((d) => d.uid === target.before);
  if (at === -1) {
    // The end of the group: after its last field, or where the group starts.
    const groupEnd = rest.reduce(
      (last, d, i) =>
        draftPlacement(d) === target.placement &&
        draftSection(d) === target.section
          ? i + 1
          : last,
      -1,
    );
    at = groupEnd === -1 ? rest.length : groupEnd;
  }
  return inDisplayOrder([...rest.slice(0, at), moved, ...rest.slice(at)]);
}

/** Everything about a draft except where it is in the list. */
function draftContent(draft: FieldDraft): string {
  return JSON.stringify([
    { ...toDefinition(draft), placement: undefined, section: undefined },
    draft.numbers,
    draft.options.map((o) => o.value),
  ]);
}

/**
 * The unsaved changes to a type's fields in words, such as "1 field added,
 * 2 edited, 1 moved", or null when there are none. A field counts as moved
 * when its part of the page or section changed, or when it is one of the
 * fewest whose move explains the new order.
 */
export function describeFieldChanges(
  saved: readonly FieldDraft[],
  drafts: readonly FieldDraft[],
): string | null {
  const before = new Map(
    inDisplayOrder(saved).map((d, i) => [d.uid, { d, i }]),
  );
  const now = inDisplayOrder(drafts);
  const kept = now.flatMap((d) => {
    const old = before.get(d.uid);
    return old ? [{ d, old: old.d, was: old.i }] : [];
  });
  const stayed = kept.filter(
    ({ d, old }) =>
      draftPlacement(d) === draftPlacement(old) &&
      draftSection(d) === draftSection(old),
  );
  // The longest run still in its old relative order did not move.
  const runs: number[] = [];
  stayed.forEach(({ was }, i) => {
    runs[i] =
      1 +
      Math.max(
        0,
        ...stayed.slice(0, i).map((o, j) => (o.was < was ? runs[j]! : 0)),
      );
  });
  const moved = kept.length - Math.max(0, ...runs);
  const edited = kept.filter(
    ({ d, old }) => draftContent(d) !== draftContent(old),
  ).length;
  const counts: [number, string][] = [
    [now.length - kept.length, "added"],
    [edited, "edited"],
    [moved, "moved"],
    [before.size - kept.length, "deleted"],
  ];
  const parts = counts.filter(([count]) => count > 0);
  if (parts.length === 0) return null;
  return parts
    .map(([count, what], i) =>
      i === 0
        ? `${count} ${count === 1 ? "field" : "fields"} ${what}`
        : `${count} ${what}`,
    )
    .join(", ");
}

/** What the author changed, for the unsaved-changes check. */
export function draftsSignature(
  drafts: readonly FieldDraft[],
  kinds: readonly string[],
): string {
  return JSON.stringify([
    drafts.map((d) => [
      toDefinition(d),
      d.numbers,
      d.options.map((o) => o.value),
    ]),
    kinds,
  ]);
}
