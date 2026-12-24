import { SaxesParser, type SaxesTagPlain } from "saxes";
import { FileRefusal } from "./refusal";
import {
  MAX_COLUMNS,
  tooManyRows,
  type Cell,
  type Sheet,
  type SheetRow,
} from "./sheet";
import { ZipArchive } from "./zip-archive";

/** The most that one part of a workbook unpacks to. */
const MAX_PART_BYTES = 60 * 1024 * 1024;
/**
 * The most text that the cells hold together. Cells can share one long text,
 * so a small file can hold much more than it unpacks to.
 */
const MAX_CHARACTERS = 20_000_000;
/** The most sheets that are read. */
const MAX_SHEETS = 50;
/** How much XML is turned into text at once. */
const DECODED_AT_ONCE = 512 * 1024;

const tooLarge = (fileName: string) =>
  new FileRefusal(
    `${fileName} is too large once unpacked. Split the sheet and import the parts one after another.`,
  );
const notAWorkbook = () =>
  new FileRefusal(
    "This file isn't an Excel workbook. Save the sheet as .xlsx and upload that file.",
  );

/**
 * Reads the sheets of a workbook, with at most `maxRows` rows under their
 * headings in all. Numbers, dates, and the last results of formulas are read
 * as the text a person would type for them.
 */
export async function readWorkbook(
  file: Uint8Array,
  fileName: string,
  maxRows: number,
): Promise<Sheet[]> {
  const archive = await ZipArchive.open(file, fileName);
  const part = async (path: string) => {
    if (!archive.has(path)) return null;
    const bytes = await archive.read(path, MAX_PART_BYTES);
    if (bytes) return bytes;
    throw tooLarge(fileName);
  };
  const { sheets, from1904 } = sheetList(
    await part("xl/workbook.xml"),
    await part("xl/_rels/workbook.xml.rels"),
  );
  let characters = 0;
  const context: CellContext = {
    shared: sharedStrings(await part("xl/sharedStrings.xml")),
    formats: numberFormats(await part("xl/styles.xml")),
    from1904,
    countCharacters: (count) => {
      characters += count;
      if (characters > MAX_CHARACTERS) throw tooLarge(fileName);
    },
  };
  const read: Sheet[] = [];
  let rowsLeft = maxRows;
  for (const { name, hidden, path } of sheets) {
    const bytes = await part(path);
    if (!bytes) throw notAWorkbook();
    const rows = sheetRows(bytes, context, rowsLeft, maxRows);
    if (!rows.length) continue;
    rowsLeft -= rows.length - 1;
    read.push({ name, hidden, rows });
  }
  return read;
}

interface XmlHandlers {
  open: (name: string, attributes: Record<string, string>) => void;
  close?: (name: string) => void;
  text?: (text: string) => void;
}

/** Tag names come without their namespace prefix. */
function parseXml(bytes: Uint8Array | null, handlers: XmlHandlers): void {
  if (!bytes) throw notAWorkbook();
  const local = (name: string) => name.slice(name.indexOf(":") + 1);
  const parser = new SaxesParser();
  parser.on("error", () => {
    throw notAWorkbook();
  });
  // No spreadsheet program writes one, and entities are declared in it.
  parser.on("doctype", () => {
    throw notAWorkbook();
  });
  parser.on("opentag", (tag: SaxesTagPlain) =>
    handlers.open(local(tag.name), tag.attributes),
  );
  parser.on("closetag", (tag) => handlers.close?.(local(tag.name)));
  parser.on("text", (text) => handlers.text?.(text));
  parser.on("cdata", (text) => handlers.text?.(text));

  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let start = 0; start < bytes.length; start += DECODED_AT_ONCE) {
    const end = start + DECODED_AT_ONCE;
    let text: string;
    try {
      text = decoder.decode(bytes.subarray(start, end), {
        stream: end < bytes.length,
      });
    } catch {
      throw notAWorkbook();
    }
    parser.write(text);
  }
  parser.close();
}

/** The sheets in the order the workbook shows them, each once. */
function sheetList(workbook: Uint8Array | null, links: Uint8Array | null) {
  const listed: { name: string; hidden: boolean; id: string }[] = [];
  let from1904 = false;
  parseXml(workbook, {
    open: (name, attributes) => {
      if (name === "workbookPr") from1904 = isTrue(attributes.date1904);
      if (name !== "sheet") return;
      const key = Object.keys(attributes).find((key) => key.endsWith(":id"));
      listed.push({
        name: unescaped(attributes.name ?? "").trim(),
        hidden: (attributes.state ?? "visible") !== "visible",
        id: (key && attributes[key]) ?? "",
      });
    },
  });
  // A chart on a page of its own is listed as a sheet and has no cells.
  const worksheets = new Map<string, string>();
  const known = new Set<string>();
  parseXml(links, {
    open: (name, { Id, Target, Type = "/worksheet" }) => {
      if (name !== "Relationship" || !Id || !Target) return;
      known.add(Id);
      if (Type.endsWith("/worksheet")) worksheets.set(Id, Target);
    },
  });
  if (!listed.length || listed.some(({ id }) => !known.has(id))) {
    throw notAWorkbook();
  }
  if (listed.length > MAX_SHEETS) {
    throw new FileRefusal(
      `This workbook has more than ${MAX_SHEETS} sheets. Split it and import the parts one after another.`,
    );
  }
  const sheets = listed.flatMap(({ id, ...sheet }) => {
    const target = worksheets.get(id);
    if (!target) return [];
    worksheets.delete(id);
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
    return [{ ...sheet, path }];
  });
  return { sheets, from1904 };
}

const isTrue = (value: string | undefined) => value === "1" || value === "true";

function sharedStrings(bytes: Uint8Array | null): string[] {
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

type NumberKind = "number" | "date" | "time" | "percent";

// The formats that every workbook has without declaring them.
const BUILT_IN_FORMATS: Record<string, NumberKind> = {
  9: "percent",
  10: "percent",
  14: "date",
  15: "date",
  16: "date",
  17: "date",
  18: "time",
  19: "time",
  20: "time",
  21: "time",
  22: "date",
  45: "time",
  46: "time",
  47: "time",
};

/** How each cell style shows a number, by the style's position. */
function numberFormats(bytes: Uint8Array | null): NumberKind[] {
  const styles: NumberKind[] = [];
  if (!bytes) return styles;
  const declared = new Map<string, NumberKind>();
  let inCells = false;
  parseXml(bytes, {
    open: (name, { numFmtId = "0", formatCode = "" }) => {
      if (name === "numFmt") declared.set(numFmtId, kindOfFormat(formatCode));
      else if (name === "cellXfs") inCells = true;
      else if (name === "xf" && inCells) {
        styles.push(
          declared.get(numFmtId) ?? BUILT_IN_FORMATS[numFmtId] ?? "number",
        );
      }
    },
    close: (name) => {
      if (name === "cellXfs") inCells = false;
    },
  });
  return styles;
}

function kindOfFormat(code: string): NumberKind {
  // Quoted words, escaped letters, and colors such as [Red] aren't fields.
  const fields = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "").toLowerCase();
  if (/[yd]/.test(fields)) return "date";
  if (/[hs]/.test(fields)) return "time";
  return fields.includes("%") ? "percent" : "number";
}

interface CellContext {
  shared: readonly string[];
  formats: readonly NumberKind[];
  from1904: boolean;
  /** Refuses the workbook once its cells hold too much. */
  countCharacters: (count: number) => void;
}

function sheetRows(
  bytes: Uint8Array,
  context: CellContext,
  rowsLeft: number,
  maxRows: number,
): SheetRow[] {
  const rows: SheetRow[] = [];
  let number = 0;
  let cells = new Map<number, Cell>();
  let column = -1;
  let type = "";
  let style = 0;
  let value = "";
  let reading = false;
  let phonetic = false;
  parseXml(bytes, {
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
          style = Number(attributes.s) || 0;
          value = "";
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
          if (column < 0 || column >= MAX_COLUMNS) break;
          const cell = cellOf(type, value, style, context);
          if (!cell) break;
          if ("text" in cell) context.countCharacters(cell.text.length);
          cells.set(column, cell);
          break;
        }
        case "row":
          if (!cells.size) break;
          if (rows.length > rowsLeft) {
            throw new FileRefusal(tooManyRows(maxRows));
          }
          rows.push({ number, cells });
      }
    },
  });
  return rows;
}

function cellOf(
  type: string,
  value: string,
  style: number,
  { shared, formats, from1904 }: CellContext,
): Cell | null {
  const written = (text: string) =>
    text.trim() ? { text: text.trim() } : null;
  if (value === "") return null;
  switch (type) {
    case "s": {
      const text = shared[Number(value)];
      if (text === undefined) throw notAWorkbook();
      return written(text);
    }
    case "inlineStr":
    case "str":
      return written(unescaped(value));
    case "b":
      return { text: isTrue(value) ? "yes" : "no" };
    case "e":
      return { problem: "error" };
    case "d":
      return written(value);
    default: {
      const number = Number(value);
      if (!Number.isFinite(number)) throw notAWorkbook();
      return { text: numberText(number, formats[style] ?? "number", from1904) };
    }
  }
}

/** A number as a person would type it: without the noise of its last digits. */
const plain = (value: number) => String(Number(value.toPrecision(15)));

function numberText(value: number, kind: NumberKind, from1904: boolean) {
  if (kind === "percent") return `${plain(value * 100)}%`;
  if (kind === "number" || value < 0) return plain(value);
  // Days since 1899-12-30, or since 1904-01-01 in some workbooks.
  const seconds = Math.round((value + (from1904 ? 1462 : 0)) * 86_400);
  const date = new Date(Date.UTC(1899, 11, 30) + seconds * 1000);
  if (Number.isNaN(date.getTime())) return plain(value);
  const [day, clock] = date.toISOString().split("T") as [string, string];
  const time = clock.slice(0, clock.startsWith(":00", 5) ? 5 : 8);
  if (kind === "time" && value < 1) return time;
  return Number.isInteger(value) ? day : `${day} ${time}`;
}

/** 0 for "A1". */
function columnOf(reference: string): number {
  let column = 0;
  for (const letter of /^[A-Z]{1,3}/.exec(reference)?.[0] ?? "") {
    column = column * 26 + letter.charCodeAt(0) - 64;
  }
  return column - 1;
}

/** Characters that XML can't hold are written as _x0008_. */
const unescaped = (text: string) =>
  text
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_match, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    )
    .replace(/\r\n?/g, "\n");
