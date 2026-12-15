/**
 * Custom field values as people read them. The web app shows values on
 * sheets and wiki infoboxes with formatFieldValue, and the API's change
 * history describes changed values with it, so both read the same.
 */

/** The parts of a field definition (FieldDefinition in @loreum/types) that shape how its values read. */
export interface FieldFormat {
  type: string;
  /** Number fields only: the unit shown after the value. */
  unit?: string;
  /** Number fields only: show the value as an ability score with its modifier. */
  abilityModifier?: boolean;
  /** Number fields only: show the value with its sign. */
  signed?: boolean;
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
 * A value as plain text: numbers with their unit (and their sign or ability
 * modifier when the field asks for one), booleans as Yes or No, lists joined
 * with commas. Entity references are shown by the caller, which knows the
 * entity names.
 */
export function formatFieldValue(
  field: FieldFormat | undefined,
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
      : field?.signed
        ? signedNumber(value)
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
  return signedNumber(Math.floor((score - 10) / 2));
}

/**
 * A number with its sign, as a bonus is written: "+3", "+0", "-1". The API's
 * describeFields uses the same rule for signed fields.
 */
function signedNumber(value: number): string {
  const text = Math.abs(value).toLocaleString("en-US", {
    maximumFractionDigits: 6,
  });
  return value < 0 ? `-${text}` : `+${text}`;
}
