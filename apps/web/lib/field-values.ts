import type { FieldDefinition } from "@loreum/types";

/** Custom field values keyed by field key; null clears a value on save. */
export type FieldValues = Record<string, unknown>;

/**
 * A stored value read as its field's type. `legacy` is true when the stored
 * value cannot be read as that type without guessing, for example "lots" in a
 * number field: `value` is then the stored value unchanged, so it can still be
 * shown and is never overwritten unless the user replaces it.
 */
export interface ReadFieldValue {
  value: unknown;
  legacy: boolean;
}

const TRUE_WORDS = new Set(["true", "yes", "y", "1"]);
const FALSE_WORDS = new Set(["false", "no", "n", "0"]);

function typed(value: unknown): ReadFieldValue {
  return { value, legacy: false };
}

function legacy(value: unknown): ReadFieldValue {
  return { value, legacy: true };
}

/**
 * Reads a stored value as its field's type. Values saved before the API
 * stored typed JSON are strings ("240", "true", "Common, Elvish"); those that
 * convert without loss come back typed, the rest come back as stored.
 */
export function readFieldValue(
  field: Pick<FieldDefinition, "type">,
  raw: unknown,
): ReadFieldValue {
  if (raw === undefined || raw === null) return typed(null);

  switch (field.type) {
    case "number": {
      if (typeof raw === "number")
        return Number.isFinite(raw) ? typed(raw) : legacy(raw);
      if (typeof raw === "string" && raw.trim() !== "") {
        const parsed = Number(raw.trim());
        return Number.isFinite(parsed) ? typed(parsed) : legacy(raw);
      }
      return raw === "" ? typed(null) : legacy(raw);
    }
    case "boolean": {
      if (typeof raw === "boolean") return typed(raw);
      if (typeof raw === "string") {
        const word = raw.trim().toLowerCase();
        if (word === "") return typed(null);
        if (TRUE_WORDS.has(word)) return typed(true);
        if (FALSE_WORDS.has(word)) return typed(false);
      }
      return legacy(raw);
    }
    case "multi_select": {
      if (Array.isArray(raw)) {
        return raw.every((v) => typeof v === "string")
          ? typed(raw)
          : legacy(raw);
      }
      if (typeof raw === "string") {
        const items = raw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        return typed(items.length ? items : null);
      }
      return legacy(raw);
    }
    default: {
      if (typeof raw === "string") return typed(raw === "" ? null : raw);
      if (typeof raw === "number" || typeof raw === "boolean") {
        return typed(String(raw));
      }
      return legacy(raw);
    }
  }
}

export function isEmptyFieldValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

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
 * A value as plain text: numbers with their unit, booleans as Yes or No, lists
 * joined with commas. Entity references are shown by the caller, which knows
 * the entity names.
 */
export function formatFieldValue(
  field: Pick<FieldDefinition, "type" | "unit" | "abilityModifier"> | undefined,
  raw: unknown,
): string {
  const { value } = field ? readFieldValue(field, raw) : typed(raw);
  if (isEmptyFieldValue(value)) return "";
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    const number = value.toLocaleString("en-US", { maximumFractionDigits: 6 });
    const text = field?.abilityModifier
      ? `${number} (${abilityModifierLabel(value)})`
      : number;
    return field?.unit ? `${text} ${field.unit}` : text;
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * The fifth edition modifier of an ability score, (score - 10) / 2 rounded
 * down, with its sign: "+3", "-1". The API's describeFields uses the same rule.
 */
export function abilityModifierLabel(score: number): string {
  const modifier = Math.floor((score - 10) / 2);
  return modifier < 0 ? String(modifier) : `+${modifier}`;
}

/**
 * Where a number sits between its field's min and max, from 0 to 1, for a
 * stat bar. Null unless both bounds are set, distinct, and the value is a
 * number; values outside the range are clamped.
 */
export function statFraction(
  field: Pick<FieldDefinition, "type" | "min" | "max">,
  raw: unknown,
): number | null {
  if (field.type !== "number") return null;
  if (field.min === undefined || field.max === undefined) return null;
  if (field.max <= field.min) return null;
  const { value } = readFieldValue(field, raw);
  if (typeof value !== "number") return null;
  const fraction = (value - field.min) / (field.max - field.min);
  return Math.min(1, Math.max(0, fraction));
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
