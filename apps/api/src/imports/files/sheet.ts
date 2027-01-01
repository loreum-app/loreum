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
export const MAX_COLUMNS = 100;

/**
 * The first cell of the instructions in Loreum's blank spreadsheet. They are
 * known by it and not by the sheet's name, which a person's own can have.
 */
export const GUIDE_MARK = "Loreum import instructions";

/**
 * The most rows that those instructions take. They don't count as rows of the
 * import. The longest that import-template.ts writes, with a full workbook of
 * full sheets, has about 9,100.
 */
export const MAX_GUIDE_ROWS = 10_000;

/** Whether these are the rows of those instructions, which hold no records. */
export function isGuide([titles]: readonly SheetRow[]): boolean {
  const first = titles?.cells.get(0);
  return first !== undefined && "text" in first && first.text === GUIDE_MARK;
}

export const tooManyRows = (maxRows: number) =>
  `One import can have up to ${maxRows.toLocaleString("en-US")} rows. Split the spreadsheet and import one part at a time.`;
