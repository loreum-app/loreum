/**
 * Custom field values as people read them. The web app shows values on
 * sheets and wiki infoboxes with formatFieldValue, and the API's change
 * history describes changed values with it, so both read the same.
 */

/** How a number reads: as typed, with its sign, as a percentage, or as a roll to beat ("3+"). */
export type NumberFormat = "plain" | "signed" | "percent" | "target";

/** The parts of a field definition (FieldDefinition in @loreum/types) that shape how its values read. */
export interface FieldFormat {
  type: string;
  /** Number and calculated fields: the unit shown after the value. */
  unit?: string;
  /** Number and calculated fields: how the number reads. Plain when absent. */
  format?: NumberFormat;
  /** Number, calculated, and pool fields: digits shown after the point. */
  decimals?: number;
}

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
  field: Pick<FieldFormat, "type">,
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
    case "pool":
      return isPool(raw) ? typed(raw) : legacy(raw);
    case "table":
      return isTableRows(raw) ? typed(raw) : legacy(raw);
    case "calculated":
      return typed(raw);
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

/** A pool value as stored: a current value and, unless calculated, a maximum. */
export interface PoolValue {
  current: number;
  max?: number;
}

function isPool(raw: unknown): raw is PoolValue {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return false;
  }
  const { current, max } = raw as Record<string, unknown>;
  return (
    typeof current === "number" &&
    Number.isFinite(current) &&
    (max === undefined || (typeof max === "number" && Number.isFinite(max)))
  );
}

/** A table value as stored: rows with an id and cells keyed by column. */
export interface TableRowValue {
  id: string;
  cells: Record<string, unknown>;
}

export function isTableRows(raw: unknown): raw is TableRowValue[] {
  return (
    Array.isArray(raw) &&
    raw.every(
      (row) =>
        row !== null &&
        typeof row === "object" &&
        typeof (row as TableRowValue).id === "string" &&
        (row as TableRowValue).cells !== null &&
        typeof (row as TableRowValue).cells === "object" &&
        !Array.isArray((row as TableRowValue).cells),
    )
  );
}

/**
 * A value as plain text: numbers in their field's format with their unit,
 * pools as "31 / 45", tables as their row count ("3 rows"), booleans as Yes
 * or No, lists joined with commas.
 * Entity references are shown by the caller, which knows the entity names.
 * A pool whose maximum is calculated shows `poolMax` when the caller has it.
 */
export function formatFieldValue(
  field: FieldFormat | undefined,
  raw: unknown,
  poolMax?: number | null,
): string {
  const { value } = field ? readFieldValue(field, raw) : typed(raw);
  if (isEmptyFieldValue(value)) return "";
  if (field?.type === "table" && isTableRows(value)) {
    return value.length === 1 ? "1 row" : `${value.length} rows`;
  }
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return formatNumber(value, field);
  if (field?.type === "pool" && isPool(value)) {
    const digits = { decimals: field.decimals };
    const max = value.max ?? poolMax;
    const current = formatNumber(value.current, digits);
    return typeof max === "number"
      ? `${current} / ${formatNumber(max, digits)}`
      : current;
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * A number as its field shows it: "205 m/s", "6″", "−1" or "+3" when signed,
 * "25.3%" for a stored 0.253, "3+" as a roll to beat. With `decimals` the
 * number shows exactly that many digits after the point; without, up to six.
 * A unit of one symbol character is written against the number.
 */
export function formatNumber(
  value: number,
  field: Pick<FieldFormat, "unit" | "format" | "decimals"> = {},
): string {
  const shown = field.format === "percent" ? value * 100 : value;
  const digits =
    field.decimals !== undefined
      ? {
          minimumFractionDigits: field.decimals,
          maximumFractionDigits: field.decimals,
        }
      : { maximumFractionDigits: 6 };
  const magnitude = Math.abs(shown).toLocaleString("en-US", digits);
  // A value that rounds to zero at the shown digits reads as 0, never -0.
  const negative = shown < 0 && /[1-9]/.test(magnitude);
  let text: string;
  if (field.format === "signed") {
    text = `${negative ? "\u2212" : "+"}${magnitude}`;
  } else {
    text = `${negative ? "-" : ""}${magnitude}`;
  }
  if (field.format === "percent") text += "%";
  if (field.format === "target") text += "+";
  if (!field.unit) return text;
  return /^[^\p{L}\p{N}]$/u.test(field.unit)
    ? `${text}${field.unit}`
    : `${text} ${field.unit}`;
}

/**
 * The fifth edition modifier of an ability score, (score - 10) / 2 rounded
 * down, with its sign: "+3", "-1". The web sheet's score boxes for fields
 * saved with the 0.12 abilityModifier option use it until they are rebuilt.
 */
export function abilityModifierLabel(score: number): string {
  const modifier = Math.floor((score - 10) / 2);
  return modifier < 0 ? String(modifier) : `+${modifier}`;
}
