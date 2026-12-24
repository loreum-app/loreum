import {
  isEmptyFieldValue,
  isTableRows,
  readFieldValue,
  type CalculatedValue,
  type CalculatedValues,
  type PoolValue,
} from "@loreum/references";
import { QUEST_REF_TARGET, type TableColumn } from "@loreum/types";
import type { FieldDefinition } from "../../entity-field-schemas/field-schema";
import {
  distinctNames,
  shortHash,
  type GameColumn,
  type GameRow,
  type GameTable,
  type GameValue,
} from "./game-data-tables";

/*
 * Stat sheets as tables. Each type of record has one table with a column per
 * field, and each table field on the sheet has a table of its own, since a
 * row holds no rows.
 */

/**
 * A value that could not be written, or a name that has a code because two
 * would be the same, listed in the export's manifest.
 */
export interface GameDataWarning {
  table: string;
  /** Empty for a name. */
  row: string;
  /** Empty for a table's name. */
  column: string;
  message: string;
}

/** A record whose sheet is written. */
export interface SheetRecord {
  id: string;
  name: string;
  kind: string | null;
  /** The type's own columns, such as a character's Species. */
  own: Record<string, string>;
  values: Record<string, unknown>;
  /** The fields a record of this kind has. */
  fields: readonly FieldDefinition[];
  calculated: CalculatedValues;
  /** Whether a linked record or quest is in the export. */
  hasLink: (id: string) => boolean;
  /** Whether a link is left out as a secret, which no warning mentions. */
  isLeftOut: (id: string) => boolean;
}

/** One table of a type's sheet, and how a record's rows in it are made. */
export interface SheetTable {
  table: GameTable;
  rows(
    record: SheetRecord,
    warn: (warning: GameDataWarning) => void,
  ): GameRow[];
}

type Cell = FieldDefinition | TableColumn;

const NAME: GameColumn = {
  name: "Name",
  type: "text",
  description: "The record's id, as in Records.",
};

const UNSET: GameColumn = {
  name: "Unset",
  type: "texts",
  description:
    "The columns this record has no value for, so an empty value can be told from 0 or false.",
};

/** The columns a field takes when its name is `base`. */
function columnNames(cell: Cell, base: string): string[] {
  switch (cell.type) {
    case "pool":
      return [`${base}Current`, `${base}Max`];
    case "calculated":
      return [base, `${base}Text`];
    case "entity_ref":
      return [`${base}Id`];
    default:
      return [base];
  }
}

function columnsOf(cell: Cell, base: string): GameColumn[] {
  const names = columnNames(cell, base);
  const described = "description" in cell ? cell.description : undefined;
  const description = described ? `${cell.label}. ${described}` : cell.label;
  switch (cell.type) {
    case "number":
      return [{ name: names[0]!, type: "number", description }];
    case "boolean":
      return [{ name: names[0]!, type: "boolean", description }];
    case "multi_select":
      return [{ name: names[0]!, type: "texts", description }];
    case "pool":
      return [
        { name: names[0]!, type: "number", description },
        { name: names[1]!, type: "number", description },
      ];
    case "calculated":
      return [
        {
          name: names[0]!,
          type: "number",
          description: `${description} The value as a number: 1 or 0 for yes or no, and 0 for text.`,
        },
        {
          name: names[1]!,
          type: "text",
          description: `${description} The value as Loreum shows it.`,
        },
      ];
    case "entity_ref":
      return [
        {
          name: names[0]!,
          type: "id",
          refersTo:
            cell.entityTypeId === QUEST_REF_TARGET ? "Quests" : "Records",
          description,
        },
      ];
    default:
      return [{ name: names[0]!, type: "text", description }];
  }
}

function isCalculated(entry: unknown): entry is CalculatedValue {
  return typeof entry === "object" && entry !== null && "display" in entry;
}

/** What each of a field's columns holds; undefined where it has no value. */
interface CellValues {
  values: (GameValue | undefined)[];
  /** Why the column at `index` has no value, when something is wrong. */
  problems?: { index: number; message: string }[];
}

const noValue = (message?: string): CellValues => ({
  values: [],
  problems: message ? [{ index: 0, message }] : [],
});

function cellValues(
  cell: Cell,
  raw: unknown,
  calculated: unknown,
  record: SheetRecord,
): CellValues {
  if (cell.type === "pool") return poolValues(raw, calculated);
  if (cell.type === "calculated") {
    if (!isCalculated(calculated)) return noValue();
    if (calculated.error) return noValue(calculated.error);
    const { value, display } = calculated;
    if (value === null || value === "") return noValue();
    return {
      values: [typeof value === "string" ? 0 : Number(value), display],
    };
  }
  const { value, legacy } = readFieldValue(cell, raw);
  if (isEmptyFieldValue(value)) return noValue();
  if (legacy) return noValue(`The stored value isn't a ${cell.type}.`);
  if (cell.type === "entity_ref") {
    const link = value as string;
    if (record.hasLink(link)) return { values: [link] };
    return record.isLeftOut(link)
      ? noValue()
      : noValue("The linked record no longer exists.");
  }
  return { values: [value as GameValue] };
}

/** A pool's current value and maximum, either of which can be missing. */
function poolValues(raw: unknown, calculated: unknown): CellValues {
  const problems: { index: number; message: string }[] = [];
  const { value, legacy } = readFieldValue({ type: "pool" }, raw);
  if (legacy) {
    problems.push({ index: 0, message: "The stored value isn't a pool." });
  }
  const pool = legacy ? null : (value as PoolValue | null);
  let max = pool?.max;
  if (
    max === undefined &&
    typeof calculated === "object" &&
    calculated !== null &&
    "max" in calculated &&
    isCalculated(calculated.max)
  ) {
    const { value: computed, error } = calculated.max;
    if (typeof computed === "number") max = computed;
    else if (error) problems.push({ index: 1, message: error });
    else if (computed !== null && computed !== "") {
      problems.push({ index: 1, message: "The maximum isn't a number." });
    }
  }
  return { values: [pool?.current, max], problems };
}

/** Writes the columns of `cells` into `row`; returns the empty ones. */
function fillCells<C extends Cell>(
  cells: readonly { cell: C; columns: GameColumn[] }[],
  read: (cell: C) => { raw: unknown; calculated: unknown },
  record: SheetRecord,
  row: GameRow,
  problem: (column: string, message: string) => void,
): string[] {
  const unset: string[] = [];
  for (const { cell, columns } of cells) {
    const { raw, calculated } = read(cell);
    const { values, problems = [] } = cellValues(cell, raw, calculated, record);
    columns.forEach((column, index) => {
      const value = values[index];
      if (value === undefined) unset.push(column.name);
      else row[column.name] = value;
    });
    for (const { index, message } of problems) {
      problem(columns[index]!.name, message);
    }
  }
  return unset;
}

function named<C extends Cell>(cells: readonly C[], reserved: string[]) {
  const names = distinctNames(cells, {
    keyOf: (cell) => cell.key,
    fallback: "Field",
    reserved,
    namesOf: columnNames,
  });
  return cells.map((cell) => {
    const { name: base, clashes } = names.get(cell)!;
    return { cell, base, clashes, columns: columnsOf(cell, base) };
  });
}

/** A warning for each field whose name has a code, on its first column. */
function clashWarnings(
  table: string,
  cells: readonly { cell: Cell; clashes: boolean; columns: GameColumn[] }[],
): GameDataWarning[] {
  return cells
    .filter(({ clashes }) => clashes)
    .map(({ cell, columns }) => ({
      table,
      row: "",
      column: columns[0]!.name,
      message: `Another field would have the same column name as ${cell.key}, so each has a code.`,
    }));
}

/** A row of the Fields table. */
function fieldRow(
  table: string,
  column: GameColumn,
  cell: Cell,
  field: FieldDefinition,
): GameRow {
  return {
    Name: `${table}_${column.name}`,
    Table: table,
    Column: column.name,
    FieldKey: cell.key,
    DisplayName: cell.label,
    FieldType: cell.type,
    Unit: cell.unit ?? "",
    Section: field.section ?? "",
    Kind: field.kind ?? "",
    Options: cell.options ?? [],
  };
}

interface SheetTables {
  tables: SheetTable[];
  /** The rows of the Fields table for all of them. */
  fields: GameRow[];
  /** A warning for each name that has a code, under the table it is in. */
  clashes: GameDataWarning[];
}

/** The tables of one type's sheet: its own, then one per table field. */
export function sheetTables(sheet: {
  name: string;
  /** What a record of the type is, for the table's description. */
  label: string;
  ownColumns: readonly GameColumn[];
  schema: readonly FieldDefinition[];
}): SheetTables {
  const fixed: GameColumn[] = [
    NAME,
    { name: "DisplayName", type: "text", description: "The record's name." },
    {
      name: "Kind",
      type: "text",
      description: "The kind of record, if any.",
    },
    ...sheet.ownColumns,
    UNSET,
  ];
  const all = named(
    sheet.schema,
    fixed.map((column) => column.name),
  );
  const cells = all.filter(({ cell }) => cell.type !== "table");
  const fields = cells.flatMap(({ cell, columns }) =>
    columns.map((column) => fieldRow(sheet.name, column, cell, cell)),
  );
  const clashes = clashWarnings(sheet.name, cells);
  const main: SheetTable = {
    table: {
      name: sheet.name,
      description: `The sheets of ${sheet.label}, one row per record.`,
      columns: [...fixed, ...cells.flatMap(({ columns }) => columns)],
    },
    rows(record, warn) {
      const has = new Set(record.fields.map((field) => field.key));
      const row: GameRow = {
        Name: record.id,
        DisplayName: record.name,
        Kind: record.kind ?? "",
        ...record.own,
      };
      const unset = fillCells(
        cells,
        ({ key }) =>
          has.has(key)
            ? { raw: record.values[key], calculated: record.calculated[key] }
            : { raw: null, calculated: null },
        record,
        row,
        (column, message) =>
          warn({ table: sheet.name, row: record.id, column, message }),
      );
      row.Unset = [
        ...sheet.ownColumns
          .map((column) => column.name)
          .filter((name) => !record.own[name]),
        ...unset,
      ];
      return [row];
    },
  };
  const children = all
    .filter(({ cell }) => cell.type === "table")
    .map(({ cell: field, base, clashes: renamed }) => {
      const name = `${sheet.name}_${base}`;
      const child = childTable(sheet, field, name);
      fields.push(...child.fields);
      if (renamed) {
        clashes.push({
          table: name,
          row: "",
          column: "",
          message: `Another field would have the same name as ${field.key}, so each has a code.`,
        });
      }
      clashes.push(...child.clashes);
      return child.table;
    });
  return { tables: [main, ...children], fields, clashes };
}

function childTable(
  sheet: { name: string; label: string },
  field: FieldDefinition,
  name: string,
): { table: SheetTable; fields: GameRow[]; clashes: GameDataWarning[] } {
  const fixed: GameColumn[] = [
    {
      name: "Name",
      type: "text",
      description: "The record's id and the row's own, joined with _.",
    },
    {
      name: "RecordId",
      type: "id",
      refersTo: sheet.name,
      description: "The record whose sheet has the row.",
    },
    {
      name: "SortOrder",
      type: "integer",
      description: "The row's place in the record's table, from 0.",
    },
    UNSET,
  ];
  const cells = named(
    field.columns ?? [],
    fixed.map((column) => column.name),
  );
  return {
    fields: cells.flatMap(({ cell, columns }) =>
      columns.map((column) => fieldRow(name, column, cell, field)),
    ),
    clashes: clashWarnings(name, cells),
    table: {
      table: {
        name,
        description: `${field.label}, from the sheets of ${sheet.label}.`,
        columns: [...fixed, ...cells.flatMap(({ columns }) => columns)],
      },
      rows(record, warn) {
        const stored = record.values[field.key];
        if (!record.fields.some(({ key }) => key === field.key)) return [];
        if (!isTableRows(stored)) return [];
        const entry = record.calculated[field.key];
        const calculated = entry && "rows" in entry ? entry.rows : {};
        return stored.map((tableRow, index) => {
          // Ids are lowercase letters and digits unless a client chose them.
          const rowKey = /^[a-z0-9]+$/.test(tableRow.id)
            ? tableRow.id
            : `row${shortHash(tableRow.id)}`;
          const row: GameRow = {
            Name: `${record.id}_${rowKey}`,
            RecordId: record.id,
            SortOrder: index,
          };
          row.Unset = fillCells(
            cells,
            ({ key }) => ({
              raw: tableRow.cells[key],
              calculated: calculated[tableRow.id]?.[key],
            }),
            record,
            row,
            (column, message) =>
              warn({ table: name, row: row.Name, column, message }),
          );
          return row;
        });
      },
    },
  };
}
