import type {
  CalculatedValue,
  CalculatedValues,
  FieldDefinition,
  TableColumn,
  TableRow,
} from "@loreum/types";
import { calculatedValues, formulaInputs } from "@loreum/references";

/*
 * Sheet values the web app reads beside the stored ones: pools, table rows,
 * and calculated values. The API computes calculated values on every read;
 * while a form is open the web app computes them again with the same
 * evaluator (liveCalculated), so a changed cooldown updates DPS as it is
 * typed.
 */

/** Most rows a table holds, as the API enforces. */
export const MAX_TABLE_ROWS = 200;

/** A table value's rows; anything that isn't a row is skipped. */
export function tableRows(raw: unknown): TableRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (row): row is TableRow =>
      row !== null &&
      typeof row === "object" &&
      typeof (row as TableRow).id === "string" &&
      (row as TableRow).cells !== null &&
      typeof (row as TableRow).cells === "object" &&
      !Array.isArray((row as TableRow).cells),
  );
}

const ROW_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** A short random row id that no row in `taken` has. */
export function newRowId(taken: ReadonlySet<string>): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const id = [...bytes]
      .map((b) => ROW_ID_ALPHABET[b % ROW_ID_ALPHABET.length])
      .join("");
    if (!taken.has(id)) return id;
  }
}

/** A pool's parts as numbers, null where a part is missing or not a number. */
export function poolParts(raw: unknown): {
  current: number | null;
  max: number | null;
} {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { current: null, max: null };
  }
  const { current, max } = raw as Record<string, unknown>;
  const finite = (n: unknown) =>
    typeof n === "number" && Number.isFinite(n) ? n : null;
  return { current: finite(current), max: finite(max) };
}

function isCalculatedValue(entry: unknown): entry is CalculatedValue {
  return entry !== null && typeof entry === "object" && "display" in entry;
}

/** A calculated field's value from a `calculated` map. */
export function calculatedField(
  calculated: CalculatedValues | undefined,
  key: string,
): CalculatedValue | undefined {
  const entry = calculated?.[key];
  return isCalculatedValue(entry) ? entry : undefined;
}

/** A pool's calculated maximum from a `calculated` map. */
export function calculatedPoolMax(
  calculated: CalculatedValues | undefined,
  key: string,
): CalculatedValue | undefined {
  const entry = calculated?.[key];
  return entry && "max" in entry ? entry.max : undefined;
}

/** One calculated cell of a table from a `calculated` map. */
export function calculatedCell(
  calculated: CalculatedValues | undefined,
  tableKey: string,
  rowId: string,
  columnKey: string,
): CalculatedValue | undefined {
  const entry = calculated?.[tableKey];
  if (!entry || !("rows" in entry)) return undefined;
  const row = Object.prototype.hasOwnProperty.call(entry.rows, rowId)
    ? entry.rows[rowId]
    : undefined;
  return row && Object.prototype.hasOwnProperty.call(row, columnKey)
    ? row[columnKey]
    : undefined;
}

/** A pool's maximum: stored, or calculated when the field has a formula for it. */
export function poolMax(
  field: Pick<FieldDefinition, "key" | "maxFormula">,
  raw: unknown,
  calculated: CalculatedValues | undefined,
): number | null {
  if (field.maxFormula !== undefined) {
    const max = calculatedPoolMax(calculated, field.key)?.value;
    return typeof max === "number" ? max : null;
  }
  return poolParts(raw).max;
}

/**
 * The formulas of a schema that read a linked record, directly or through
 * other formulas, as nodes: "dps" for a field, "hit_points.max" for a pool
 * maximum, "hardpoints.dps" for a table column. A table read by an
 * aggregate counts as reading a link when any of its calculated columns
 * does, which may include a few formulas that don't.
 */
export function formulasReadingLinks(
  schema: readonly FieldDefinition[],
): Set<string> {
  const byKey = new Map(schema.map((f) => [f.key, f]));
  const tableColumns = (table: FieldDefinition) =>
    (table.columns ?? [])
      .filter((c) => c.type === "calculated")
      .map((c) => `${table.key}.${c.key}`);

  // Each formula's direct link reads and the formulas it depends on.
  const nodes = new Map<string, { link: boolean; uses: string[] }>();
  const readField = (name: string, into: { link: boolean; uses: string[] }) => {
    const field = byKey.get(name);
    if (!field) return;
    if (field.type === "entity_ref") into.link = true;
    else if (field.type === "calculated") into.uses.push(field.key);
    else if (field.type === "pool" && field.maxFormula !== undefined) {
      into.uses.push(`${field.key}.max`);
    } else if (field.type === "table") into.uses.push(...tableColumns(field));
  };
  for (const field of schema) {
    if (field.type === "calculated" && field.formula !== undefined) {
      const node = { link: false, uses: [] as string[] };
      for (const name of formulaInputs(field.formula)) readField(name, node);
      nodes.set(field.key, node);
    }
    if (field.type === "pool" && field.maxFormula !== undefined) {
      const node = { link: false, uses: [] as string[] };
      for (const name of formulaInputs(field.maxFormula)) readField(name, node);
      nodes.set(`${field.key}.max`, node);
    }
    for (const column of field.columns ?? []) {
      if (column.type !== "calculated" || column.formula === undefined) {
        continue;
      }
      const node = { link: false, uses: [] as string[] };
      for (const name of formulaInputs(column.formula)) {
        const sibling = field.columns?.find((c) => c.key === name);
        if (sibling?.type === "entity_ref") node.link = true;
        else if (sibling?.type === "calculated") {
          node.uses.push(`${field.key}.${sibling.key}`);
        } else if (!sibling) readField(name, node);
      }
      nodes.set(`${field.key}.${column.key}`, node);
    }
  }

  const reading = new Set(
    [...nodes].filter(([, node]) => node.link).map(([key]) => key),
  );
  for (let changed = true; changed;) {
    changed = false;
    for (const [key, node] of nodes) {
      if (!reading.has(key) && node.uses.some((use) => reading.has(use))) {
        reading.add(key);
        changed = true;
      }
    }
  }
  return reading;
}

/**
 * Calculated values for a form's values. Formulas are computed here, except
 * those that read a linked record: the web app doesn't have the linked
 * records' fields, so those keep the value from the last read (`lastRead`),
 * and a table row added since then shows them empty until it is saved.
 */
export function liveCalculated(
  schema: readonly FieldDefinition[],
  values: Readonly<Record<string, unknown>>,
  lastRead: CalculatedValues | undefined,
): CalculatedValues {
  const local = calculatedValues(schema, values);
  const links = formulasReadingLinks(schema);
  if (links.size === 0) return local;
  const merged: CalculatedValues = { ...local };
  for (const field of schema) {
    if (field.type === "calculated" && links.has(field.key)) {
      const last = calculatedField(lastRead, field.key);
      if (last) merged[field.key] = last;
    } else if (field.type === "pool" && links.has(`${field.key}.max`)) {
      const last = calculatedPoolMax(lastRead, field.key);
      if (last) merged[field.key] = { max: last };
    } else if (field.type === "table") {
      const entry = local[field.key];
      if (!entry || !("rows" in entry)) continue;
      const rows = Object.fromEntries(
        Object.entries(entry.rows).map(([rowId, cells]) => [
          rowId,
          Object.fromEntries(
            Object.entries(cells).map(([columnKey, value]) => [
              columnKey,
              (links.has(`${field.key}.${columnKey}`) &&
                calculatedCell(lastRead, field.key, rowId, columnKey)) ||
                value,
            ]),
          ),
        ]),
      );
      merged[field.key] = { rows };
    }
  }
  return merged;
}

/**
 * The calculated fields that score boxes show inside the box, by key. The
 * sheet doesn't show them again as their own cells.
 */
export function boxNoteKeys(schema: readonly FieldDefinition[]): Set<string> {
  const keys = new Set(schema.map((f) => f.key));
  return new Set(
    schema
      .filter((f) => f.display === "box" && f.boxNote && keys.has(f.boxNote))
      .map((f) => f.boxNote!),
  );
}

/** A table column as a field, for the formatting and input code fields share. */
export function columnAsField(column: TableColumn): FieldDefinition {
  return { ...column };
}

/**
 * A stored number as a form shows it: a percentage as 25.3 for a stored
 * 0.253. Rounded to twelve significant digits so 0.253 doesn't read as
 * 25.299999999999997.
 */
export function numberForInput(
  value: number,
  format: FieldDefinition["format"],
): number {
  return format === "percent" ? Number((value * 100).toPrecision(12)) : value;
}

/** A number typed in a form as it is stored: 25.3 typed as a percentage is 0.253. */
export function numberFromInput(
  typed: number,
  format: FieldDefinition["format"],
): number {
  return format === "percent" ? Number((typed / 100).toPrecision(12)) : typed;
}
