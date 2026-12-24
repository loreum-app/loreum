/** What a cell holds: its text, or why it has none. Empty cells are left out. */
export type Cell = { text: string } | { problem: "error" };

export interface SheetRow {
  /** As the spreadsheet program shows it, from 1. */
  number: number;
  /** By column, from 0. */
  cells: ReadonlyMap<number, Cell>;
}

export interface Sheet {
  /** Null in a file that holds one table. */
  name: string | null;
  /** Hidden in the spreadsheet program. */
  hidden: boolean;
  /** The rows that hold anything, in order. The first holds the headings. */
  rows: SheetRow[];
}

/** Columns past this are ignored. */
export const MAX_COLUMNS = 60;

export const tooManyRows = (maxRows: number) =>
  `One import can hold ${maxRows.toLocaleString("en-US")} rows. Split the spreadsheet and import the parts one after another.`;
