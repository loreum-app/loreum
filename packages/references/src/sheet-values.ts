/**
 * Calculated values of one record as API responses carry them: each value
 * with its display text, read the way formatFieldValue reads stored values.
 */
import { formatFieldValue, type FieldFormat } from "./field-values";
import {
  evaluateSheet,
  isFormulaError,
  type EvaluateOptions,
  type FormulaColumn,
  type FormulaField,
  type FormulaValue,
} from "./formula";

/** A computed value: `display` is empty for an empty value or an error. */
export interface CalculatedValue {
  value: number | string | boolean | null;
  display: string;
  /** Why the value couldn't be computed, in a sentence. */
  error?: string;
}

/** A pool's calculated maximum. */
export interface CalculatedPoolMax {
  max: CalculatedValue;
}

/** A table's calculated cells: row id → column key → value. */
export interface CalculatedRows {
  rows: Record<string, Record<string, CalculatedValue>>;
}

export type CalculatedEntry =
  CalculatedValue | CalculatedPoolMax | CalculatedRows;

/** Calculated values by field key. */
export type CalculatedValues = Record<string, CalculatedEntry>;

/** A field as the sheet reads it: what formulas need and how values read. */
export type SheetField = FormulaField &
  FieldFormat & { columns?: (FormulaColumn & FieldFormat)[] };

function shown(format: FieldFormat, value: FormulaValue): CalculatedValue {
  if (isFormulaError(value)) {
    return { value: null, display: "", error: value.error };
  }
  return { value, display: formatFieldValue(format, value) };
}

/**
 * Every calculated field, calculated pool maximum, and calculated table cell
 * of a record, keyed by field key. Built with Object.fromEntries so a stored
 * key such as "__proto__" stays an ordinary key.
 */
export function calculatedValues(
  fields: readonly SheetField[],
  values: Readonly<Record<string, unknown>>,
  options: EvaluateOptions = {},
): CalculatedValues {
  const results = evaluateSheet(fields, values, options);
  const entries: [string, CalculatedEntry][] = [];
  for (const field of fields) {
    const calculated = results.fields.get(field.key);
    if (calculated !== undefined) {
      entries.push([
        field.key,
        shown({ ...field, type: "calculated" }, calculated),
      ]);
      continue;
    }
    const max = results.poolMax.get(field.key);
    if (max !== undefined) {
      entries.push([
        field.key,
        { max: shown({ type: "calculated", decimals: field.decimals }, max) },
      ]);
      continue;
    }
    const rows = results.rows.get(field.key);
    if (rows !== undefined) {
      const columns = new Map((field.columns ?? []).map((c) => [c.key, c]));
      entries.push([
        field.key,
        {
          rows: Object.fromEntries(
            [...rows].map(([rowId, cells]) => [
              rowId,
              Object.fromEntries(
                [...cells].map(([key, value]) => [
                  key,
                  shown({ ...columns.get(key), type: "calculated" }, value),
                ]),
              ),
            ]),
          ),
        },
      ]);
    }
  }
  return Object.fromEntries(entries);
}
