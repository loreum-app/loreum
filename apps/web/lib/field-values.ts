import type { FieldDefinition, FieldPlacement } from "@loreum/types";
import { isEmptyFieldValue } from "@loreum/references";

export {
  formatFieldValue,
  formatNumber,
  isEmptyFieldValue,
  readFieldValue,
  type ReadFieldValue,
} from "@loreum/references";

/** Custom field values keyed by field key; null clears a value on save. */
export type FieldValues = Record<string, unknown>;

/**
 * The changes to send on save: schema fields whose value differs from the
 * value the form started with, with emptied values as null. The API merges by
 * key, so values of fields no longer in the schema, and legacy values the user
 * did not touch, are left as stored.
 */
export function changedFieldValues(
  schemaKeys: readonly string[],
  original: FieldValues,
  edited: FieldValues,
): FieldValues {
  const changes: FieldValues = {};
  for (const key of schemaKeys) {
    if (!(key in edited)) continue;
    const value = edited[key];
    const next = isEmptyFieldValue(value) ? null : value;
    const before = isEmptyFieldValue(original[key]) ? null : original[key];
    if (JSON.stringify(before) !== JSON.stringify(next)) changes[key] = next;
  }
  return changes;
}

/** Labels of required fields with no value, in schema order. */
export function missingRequiredFields(
  schema: FieldDefinition[],
  values: FieldValues,
): string[] {
  return schema
    .filter((f) => f.required && f.type !== "boolean")
    .filter((f) => isEmptyFieldValue(values[f.key]))
    .map((f) => f.label);
}

/**
 * The value as a link target when it is an absolute http or https URL, else
 * null. The API checks URL fields on write, but values stored before that
 * check may hold any text, such as a javascript: URL, and must not become a
 * link.
 */
export function httpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    // Return the parsed form, not the stored text, so the link the browser
    // follows is exactly the address that was checked.
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/**
 * Whether a field's values read better as a block under the label than beside
 * it: long text, which can run to paragraphs with line breaks.
 */
export function isBlockField(field: Pick<FieldDefinition, "type">): boolean {
  return field.type === "textarea";
}

/** Where a record's page shows the field; the summary unless it says sheet. */
export function fieldPlacement(
  field: Pick<FieldDefinition, "placement">,
): FieldPlacement {
  return field.placement === "sheet" ? "sheet" : "summary";
}

/** The schema's fields shown in one placement, in schema order. */
export function fieldsPlacedIn(
  schema: FieldDefinition[],
  placement: FieldPlacement,
): FieldDefinition[] {
  return schema.filter((f) => fieldPlacement(f) === placement);
}

/**
 * How a sheet lays a field out, by its type and display options: a number or
 * calculated value shown as a box as a score box, a pool as a bar, tick
 * boxes, or a count, a table across the sheet, long text as a block, a list
 * of options as a cell two columns wide, and anything else as a cell of the
 * grid. A number saved with the 0.12 ability score option reads as a cell.
 */
export type SheetCellKind =
  "box" | "pool" | "table" | "block" | "wide" | "cell";

export function sheetCellKind(
  field: Pick<FieldDefinition, "type" | "display">,
): SheetCellKind {
  if (
    (field.type === "number" || field.type === "calculated") &&
    field.display === "box"
  ) {
    return "box";
  }
  if (field.type === "pool") return "pool";
  if (field.type === "table") return "table";
  if (isBlockField(field)) return "block";
  if (field.type === "multi_select") return "wide";
  return "cell";
}

/** How a run of fields is arranged: tables and long text are full width. */
export type SheetRunLayout = "boxes" | "pools" | "cells" | "table" | "block";

const RUN_LAYOUTS: Record<SheetCellKind, SheetRunLayout> = {
  box: "boxes",
  pool: "pools",
  cell: "cells",
  wide: "cells",
  table: "table",
  block: "block",
};

/** Neighboring fields of a section that share one layout. */
export interface SheetRun {
  layout: SheetRunLayout;
  fields: FieldDefinition[];
}

export interface SheetSection {
  /** Null for fields that belong to no section. */
  name: string | null;
  /** The section's fields in schema order, split where the layout changes. */
  runs: SheetRun[];
}

/**
 * Fields grouped as groupFieldsBySection does, in the order the form and the
 * designer show them. A calculated field that a score box shows as its note
 * is left out, since the box shows it.
 */
export function sheetSections(schema: FieldDefinition[]): SheetSection[] {
  const notes = new Set(
    schema
      .filter((f) => sheetCellKind(f) === "box" && f.boxNote)
      .map((f) => f.boxNote),
  );
  return groupFieldsBySection(schema).map(({ name, fields }) => {
    const runs: SheetRun[] = [];
    for (const field of fields) {
      const layout = RUN_LAYOUTS[sheetCellKind(field)];
      if (layout === "cells" && notes.has(field.key)) continue;
      const last = runs.at(-1);
      if (last?.layout === layout) last.fields.push(field);
      else runs.push({ layout, fields: [field] });
    }
    return { name, runs };
  });
}

export interface FieldSection {
  /** Null for fields that belong to no section. */
  name: string | null;
  fields: FieldDefinition[];
}

/**
 * Fields grouped by section: fields without a section first, then each
 * section in the order its first field appears. Empty groups are left out.
 */
export function groupFieldsBySection(
  schema: FieldDefinition[],
): FieldSection[] {
  const groups: FieldSection[] = [{ name: null, fields: [] }];
  for (const field of schema) {
    const name = field.section?.trim() || null;
    let group = groups.find((g) => g.name === name);
    if (!group) {
      group = { name, fields: [] };
      groups.push(group);
    }
    group.fields.push(field);
  }
  return groups.filter((g) => g.fields.length > 0);
}

/** Stored keys with a value whose field is no longer in the schema. */
export function retiredFieldKeys(
  schema: FieldDefinition[],
  stored: FieldValues,
): string[] {
  const known = new Set(schema.map((f) => f.key));
  return Object.keys(stored).filter(
    (key) => !known.has(key) && !isEmptyFieldValue(stored[key]),
  );
}

/**
 * A JSON field column as an object. Rows written before migration
 * 20261130200000 may hold a JSON string, and the API serves those as {}.
 */
export function fieldValuesOf(value: unknown): FieldValues {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as FieldValues)
    : {};
}

/** Fields in display order: the order groupFieldsBySection shows them. */
export function orderFieldsBySection(
  schema: FieldDefinition[],
): FieldDefinition[] {
  return groupFieldsBySection(schema).flatMap((group) => group.fields);
}
