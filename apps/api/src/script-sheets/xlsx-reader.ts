import { inflateRawSync } from "node:zlib";
import { SaxesParser, type SaxesTagPlain } from "saxes";

/*
 * Reads the text of a sheet of an .xlsx file, which may be made to do harm:
 * a small archive can unpack to gigabytes, whatever sizes it states. Every
 * limit here is on what is really read. The work is done in one go, so call
 * readXlsx (read-xlsx.ts), which does it in a thread of its own.
 */

/** What a cell holds: its text, or why its text can't be told. */
export type Cell =
  { text: string } | { problem: "formula" | "number" | "error" };

export interface SheetRow {
  /** As the spreadsheet program shows it, from 1. */
  number: number;
  /** By column, from 0. Empty cells are left out. */
  cells: ReadonlyMap<number, Cell>;
}

export interface ReadOptions {
  /** Rows after the first one, which holds the titles. */
  maxRows: number;
  /**
   * Titles that the wanted sheet has in its first row. When none of the first
   * SHEETS_SEARCHED sheets has them all, the first sheet is read.
   */
  titles?: readonly string[];
  /**
   * Which columns are wanted, by their title. Below the titles, only the
   * first column that matches each is read. Without any, all of them are.
   */
  columns?: readonly RegExp[];
}

/** The file can't be read. The message says why, for the person who sent it. */
export class WorkbookRefused extends Error {}

/** The most that the parts of a workbook that are read unpack to, together. */
const MAX_UNPACKED_BYTES = 100 * 1024 * 1024;
/**
 * The most text that is read from the cells of a workbook, in UTF-16 units,
 * over all the sheets that are looked at. A cell counts as CELL_CHARACTERS
 * more, for the memory it takes whatever it holds.
 */
const MAX_CHARACTERS = 40_000_000;
const CELL_CHARACTERS = 50;
/** How many sheets are searched for the wanted titles. */
export const SHEETS_SEARCHED = 20;
/** Columns past this are ignored. */
const MAX_COLUMNS = 60;
/** How much XML is parsed at a time. */
const PARSED_AT_ONCE = 512 * 1024;

const NOT_A_WORKBOOK =
  "This file isn't an Excel workbook. Save the sheet as .xlsx and upload that file.";
export const TOO_LARGE =
  "This workbook is too large once unpacked. Split the sheet and upload the parts one after another.";
const refused = (message: string) => new WorkbookRefused(message);

/** The rows that hold anything, of the wanted sheet. */
export function readSheet(
  file: Uint8Array,
  { maxRows, titles = [], columns }: ReadOptions,
): SheetRow[] {
  const archive = openArchive(file);
  const paths = sheetPaths(archive);
  const shared = sharedStrings(archive.read("xl/sharedStrings.xml"));
  const budget = { characters: MAX_CHARACTERS };
  const read = (path: string, firstOnly: boolean) => {
    const sheet = archive.read(path);
    if (!sheet) throw refused(NOT_A_WORKBOOK);
    return sheetRows(sheet, shared, {
      maxRows,
      columns,
      budget,
      firstOnly,
    });
  };
  const isWanted = (path: string) => {
    const [first] = read(path, true);
    const found = new Set(
      [...(first?.cells.values() ?? [])].map((cell) =>
        "text" in cell ? cell.text.trim() : "",
      ),
    );
    return titles.every((title) => found.has(title));
  };
  const wanted =
    titles.length && paths.length > 1
      ? paths.slice(0, SHEETS_SEARCHED).find(isWanted)
      : undefined;
  return read(wanted ?? paths[0]!, false);
}

// ── The archive ───────────────────────────────────────────────────────────

interface Archive {
  /** A part's bytes, or undefined when the archive has no such part. */
  read: (name: string) => Buffer | undefined;
}

const DIRECTORY_END = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
/** The longest comment an archive ends with, and the record before it. */
const MAX_END_LENGTH = 0xffff + 22;

/**
 * Reads the list of parts at the end of a ZIP archive, and unpacks a part
 * when it is asked for. zlib stops at the limit, so the sizes that the
 * archive states are never used to unpack. An archive that has a name twice
 * is refused, as programs differ in which of the two they read.
 */
function openArchive(bytes: Uint8Array): Archive {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = new Map<
    string,
    { method: number; packedSize: number; header: number }
  >();
  try {
    let end = file.length - 22;
    const earliest = Math.max(0, file.length - MAX_END_LENGTH);
    while (end >= earliest && file.readUInt32LE(end) !== DIRECTORY_END) end--;
    if (end < earliest) throw refused(NOT_A_WORKBOOK);
    const count = file.readUInt16LE(end + 10);
    let at = file.readUInt32LE(end + 16);
    for (let index = 0; index < count; index += 1) {
      if (file.readUInt32LE(at) !== DIRECTORY_ENTRY) {
        throw refused(NOT_A_WORKBOOK);
      }
      const nameEnd = at + 46 + file.readUInt16LE(at + 28);
      const name = file.toString("utf8", at + 46, nameEnd);
      if (parts.has(name)) throw refused(NOT_A_WORKBOOK);
      parts.set(name, {
        method: file.readUInt16LE(at + 10),
        packedSize: file.readUInt32LE(at + 20),
        header: file.readUInt32LE(at + 42),
      });
      at = nameEnd + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
    }
  } catch {
    throw refused(NOT_A_WORKBOOK);
  }

  let left = MAX_UNPACKED_BYTES;
  const unpack = (packed: Buffer, method: number) => {
    if (method === 0) return packed;
    if (method !== 8) throw refused(NOT_A_WORKBOOK);
    // zlib takes no limit of 0.
    return inflateRawSync(packed, { maxOutputLength: Math.max(left, 1) });
  };
  return {
    read: (name) => {
      const part = parts.get(name);
      if (!part) return undefined;
      let content: Buffer;
      try {
        const { header, packedSize, method } = part;
        if (file.readUInt32LE(header) !== LOCAL_HEADER) {
          throw refused(NOT_A_WORKBOOK);
        }
        const start =
          header +
          30 +
          file.readUInt16LE(header + 26) +
          file.readUInt16LE(header + 28);
        content = unpack(file.subarray(start, start + packedSize), method);
      } catch (error) {
        const isTooLarge =
          (error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE";
        throw refused(isTooLarge ? TOO_LARGE : NOT_A_WORKBOOK);
      }
      left -= content.length;
      if (left < 0) throw refused(TOO_LARGE);
      return content;
    },
  };
}

// ── The sheets ────────────────────────────────────────────────────────────

interface XmlHandlers {
  open: (name: string, attributes: Record<string, string>) => void;
  close?: (name: string) => void;
  text?: (text: string) => void;
  /** Asked now and then; the rest is left unread once it is true. */
  isDone?: () => boolean;
}

/** Tag names come without their namespace prefix. */
function parseXml(bytes: Uint8Array | undefined, handlers: XmlHandlers) {
  if (!bytes) throw refused(NOT_A_WORKBOOK);
  const local = (name: string) => name.slice(name.indexOf(":") + 1);
  const parser = new SaxesParser();
  parser.on("error", () => {
    throw refused(NOT_A_WORKBOOK);
  });
  // No spreadsheet program writes one, and entities are declared in it.
  parser.on("doctype", () => {
    throw refused(NOT_A_WORKBOOK);
  });
  parser.on("opentag", (tag: SaxesTagPlain) =>
    handlers.open(local(tag.name), tag.attributes),
  );
  parser.on("closetag", (tag) => handlers.close?.(local(tag.name)));
  parser.on("text", (text) => handlers.text?.(text));
  parser.on("cdata", (text) => handlers.text?.(text));

  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let start = 0; start < bytes.length; start += PARSED_AT_ONCE) {
    const end = start + PARSED_AT_ONCE;
    let text: string;
    try {
      text = decoder.decode(bytes.subarray(start, end), {
        stream: end < bytes.length,
      });
    } catch {
      throw refused(NOT_A_WORKBOOK);
    }
    parser.write(text);
    if (handlers.isDone?.()) return;
  }
  parser.close();
}

/** The paths of the sheets, in the order the workbook shows them. */
function sheetPaths(archive: Archive): string[] {
  const ids: string[] = [];
  parseXml(archive.read("xl/workbook.xml"), {
    open: (name, attributes) => {
      if (name !== "sheet") return;
      const key = Object.keys(attributes).find((key) => key.endsWith(":id"));
      if (key) ids.push(attributes[key]!);
    },
  });
  const targets = new Map<string, string>();
  parseXml(archive.read("xl/_rels/workbook.xml.rels"), {
    open: (name, { Id, Target }) => {
      if (name === "Relationship" && Id && Target) targets.set(Id, Target);
    },
  });
  const paths = new Set(
    ids.flatMap((id) => {
      const target = targets.get(id);
      if (!target) return [];
      return target.startsWith("/") ? target.slice(1) : `xl/${target}`;
    }),
  );
  if (!paths.size) throw refused(NOT_A_WORKBOOK);
  return [...paths];
}

function sharedStrings(bytes: Uint8Array | undefined): string[] {
  const strings: string[] = [];
  // A workbook without text cells, or with inline ones only, has none.
  if (!bytes) return strings;
  let current = "";
  let inText = false;
  let phonetic = false;
  parseXml(bytes, {
    open: (name) => {
      if (name === "si") current = "";
      else if (name === "rPh") phonetic = true;
      else if (name === "t") inText = !phonetic;
    },
    text: (text) => {
      if (inText) current += text;
    },
    close: (name) => {
      if (name === "si") strings.push(unescaped(current));
      else if (name === "rPh") phonetic = false;
      else if (name === "t") inText = false;
    },
  });
  return strings;
}

function sheetRows(
  bytes: Uint8Array,
  shared: readonly string[],
  {
    maxRows,
    columns,
    budget,
    firstOnly,
  }: Pick<ReadOptions, "maxRows" | "columns"> & {
    budget: { characters: number };
    firstOnly: boolean;
  },
): SheetRow[] {
  const rows: SheetRow[] = [];
  /** The columns read below the titles, once those are known; null for all. */
  let wanted: ReadonlySet<number> | null = null;
  let number = 0;
  let cells = new Map<number, Cell>();
  let column = -1;
  let type = "";
  let value = "";
  let formula = false;
  let reading = false;
  let phonetic = false;
  parseXml(bytes, {
    isDone: () => firstOnly && rows.length > 0,
    open: (name, attributes) => {
      switch (name) {
        case "row":
          number = Number(attributes.r) || number + 1;
          cells = new Map();
          column = -1;
          break;
        case "c":
          column = attributes.r ? columnOf(attributes.r) : column + 1;
          type = attributes.t ?? "n";
          value = "";
          formula = false;
          break;
        case "f":
          formula = true;
          break;
        case "rPh":
          phonetic = true;
          break;
        case "v":
        case "t":
          reading = !phonetic;
      }
    },
    text: (text) => {
      if (reading) value += text;
    },
    close: (name) => {
      switch (name) {
        case "v":
        case "t":
          reading = false;
          break;
        case "rPh":
          phonetic = false;
          break;
        case "c": {
          if (column >= MAX_COLUMNS || wanted?.has(column) === false) break;
          const cell = cellOf({ type, value, formula }, shared);
          if (!cell) break;
          // Cells can share one long text, so a small file can hold many.
          budget.characters -= CELL_CHARACTERS;
          if ("text" in cell) budget.characters -= cell.text.length;
          if (budget.characters < 0) throw refused(TOO_LARGE);
          cells.set(column, cell);
          break;
        }
        case "row":
          if (!cells.size) break;
          // The first row holds the titles.
          if (rows.length > maxRows && !firstOnly) {
            throw refused(
              `This sheet has more than ${maxRows.toLocaleString("en-US")} rows. Split it and upload the parts one after another.`,
            );
          }
          rows.push({ number, cells });
          // The rest of what was parsed with the first row isn't needed.
          if (firstOnly) wanted = new Set();
          else if (columns && !wanted) wanted = columnsTitled(cells, columns);
      }
    },
  });
  return rows;
}

/** The first column whose title matches each pattern. */
function columnsTitled(
  titles: SheetRow["cells"],
  patterns: readonly RegExp[],
): Set<number> {
  const found = patterns.flatMap((pattern) => {
    const match = [...titles].find(
      ([, cell]) => "text" in cell && pattern.test(cell.text.trim()),
    );
    return match ? [match[0]] : [];
  });
  return new Set(found);
}

function cellOf(
  { type, value, formula }: { type: string; value: string; formula: boolean },
  shared: readonly string[],
): Cell | null {
  if (formula) return { problem: "formula" };
  if (value === "") return null;
  switch (type) {
    case "s": {
      const text = shared[Number(value)];
      if (text === undefined) throw refused(NOT_A_WORKBOOK);
      return text ? { text } : null;
    }
    case "inlineStr":
    case "str":
      return { text: unescaped(value) };
    case "e":
      return { problem: "error" };
    default:
      return { problem: "number" };
  }
}

/** 0 for "A1". */
function columnOf(reference: string): number {
  let column = 0;
  for (const letter of /^[A-Z]{1,3}/.exec(reference)?.[0] ?? "") {
    column = column * 26 + letter.charCodeAt(0) - 64;
  }
  return column - 1;
}

const unescaped = (text: string) =>
  text
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_match, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    )
    .replace(/\r\n?/g, "\n");
