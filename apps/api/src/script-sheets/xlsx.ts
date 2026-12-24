import { BadRequestException } from "@nestjs/common";
import { unzipSync } from "fflate";
import { SaxesParser, type SaxesTagPlain } from "saxes";
import { setImmediate } from "node:timers/promises";
import { ZipStream } from "../projects/export/zip-stream";

/*
 * Reads and writes the one kind of spreadsheet that script sheets need: a
 * table of text in an .xlsx file. Every cell is written as text, so a line
 * that begins with = + - or @ is never a formula, and keeps its first letter.
 */

export interface SheetColumn {
  title: string;
  /** In characters. */
  width: number;
  rightToLeft?: boolean;
}

/** How many rows are written before other requests get a turn. */
const ROWS_AT_ONCE = 500;

/** The most a cell holds in Excel, in UTF-16 units. */
export const MAX_CELL_LENGTH = 32_767;

const NS = "http://schemas.openxmlformats.org";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = `${NS}/officeDocument/2006/relationships`;
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

// Number format 49 is "text": what is typed into such a cell stays text.
const STYLE = { text: 0, heading: 1, rightToLeft: 2, rightToLeftHeading: 3 };
const cellFormat = (font: number, alignment: string) =>
  `<xf numFmtId="49" fontId="${font}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"${alignment}/></xf>`;
const RIGHT_TO_LEFT = ' horizontal="right" readingOrder="2"';
const STYLES = `${XML}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4">${cellFormat(0, "")}${cellFormat(1, "")}${cellFormat(0, RIGHT_TO_LEFT)}${cellFormat(1, RIGHT_TO_LEFT)}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const PARTS: Record<string, string> = {
  "[Content_Types].xml": `${XML}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/></Types>`,
  "_rels/.rels": `${XML}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  "xl/_rels/workbook.xml.rels": `${XML}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
  "xl/styles.xml": STYLES,
};

/** Writes a workbook with one sheet, whose first row holds the titles. */
export async function writeXlsx(
  name: string,
  columns: readonly SheetColumn[],
  rows: AsyncIterable<readonly string[]> | Iterable<readonly string[]>,
): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  const zip = new ZipStream(
    {
      write: (chunk) => {
        chunks.push(chunk);
        return Promise.resolve();
      },
    },
    new Date(),
  );
  for (const [path, text] of Object.entries(PARTS)) await zip.file(path, text);
  await zip.file(
    "xl/workbook.xml",
    `${XML}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets><sheet name="${escaped(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );

  const rowXml = (cells: readonly string[], number: number) => {
    const xml = cells.map((text, index) => {
      if (!text) return "";
      const heading = number === 1;
      const style = columns[index]!.rightToLeft
        ? heading
          ? STYLE.rightToLeftHeading
          : STYLE.rightToLeft
        : heading
          ? STYLE.heading
          : STYLE.text;
      return `<c r="${letters(index)}${number}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escaped(text)}</t></is></c>`;
    });
    return `<row r="${number}">${xml.join("")}</row>`;
  };
  const sheet = zip.open("xl/worksheets/sheet1.xml");
  const widths = columns
    .map(
      ({ width, rightToLeft }, index) =>
        `<col min="${index + 1}" max="${index + 1}" width="${width}" style="${rightToLeft ? STYLE.rightToLeft : STYLE.text}" customWidth="1"/>`,
    )
    .join("");
  await sheet.write(
    `${XML}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData>${rowXml(
      columns.map(({ title }) => title),
      1,
    )}`,
  );
  let number = 1;
  for await (const row of rows) {
    await sheet.write(rowXml(row, ++number));
    if (number % ROWS_AT_ONCE === 0) await setImmediate();
  }
  await sheet.write("</sheetData></worksheet>");
  await sheet.close();
  await zip.end();
  return Buffer.concat(chunks);
}

/** "A" for 0, "AA" for 26. */
function letters(index: number): string {
  const rest = Math.floor(index / 26);
  return (
    (rest ? letters(rest - 1) : "") + String.fromCharCode(65 + (index % 26))
  );
}

/** 0 for "A1". */
function columnOf(reference: string): number {
  let column = 0;
  for (const letter of /^[A-Z]{1,3}/.exec(reference)?.[0] ?? "") {
    column = column * 26 + letter.charCodeAt(0) - 64;
  }
  return column - 1;
}

// Characters that XML can't hold are written as _x0008_, so a text that
// already reads like that needs its underscore written the same way.
const code = (character: string) =>
  `_x${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`;

function escaped(text: string): string {
  return (
    text
      // Half of a character that takes two units.
      .replace(/\p{Surrogate}/gu, "\ufffd")
      .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_")
      // eslint-disable-next-line no-control-regex
      .replace(/[\0-\x08\x0b-\x1f\ufffe\uffff]/g, code)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
  );
}

const unescaped = (text: string) =>
  text
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_match, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    )
    .replace(/\r\n?/g, "\n");

// ── Reading ───────────────────────────────────────────────────────────────

/** What a cell holds: its text, or why its text can't be told. */
export type Cell =
  { text: string } | { problem: "formula" | "number" | "error" };

export interface SheetRow {
  /** As the spreadsheet program shows it, from 1. */
  number: number;
  /** By column, from 0. Empty cells are left out. */
  cells: ReadonlyMap<number, Cell>;
}

/** The most that one part of a workbook unpacks to. */
const MAX_PART_BYTES = 60 * 1024 * 1024;
/** Columns past this are ignored. */
const MAX_COLUMNS = 60;
/** How much XML is parsed before other requests get a turn. */
const PARSED_AT_ONCE = 512 * 1024;

const NOT_A_WORKBOOK =
  "This file isn't an Excel workbook. Save the sheet as .xlsx and upload that file.";
const refused = (message: string) => new BadRequestException(message);

/** Reads the rows of a workbook's first sheet that hold anything. */
export async function readXlsx(
  file: Uint8Array,
  maxRows: number,
): Promise<SheetRow[]> {
  const workbook = unpack(file, [
    "xl/workbook.xml",
    "xl/_rels/workbook.xml.rels",
    "xl/sharedStrings.xml",
  ]);
  const path = await firstSheet(workbook);
  const sheet = unpack(file, [path])[path];
  if (!sheet) throw refused(NOT_A_WORKBOOK);
  const shared = await sharedStrings(workbook["xl/sharedStrings.xml"]);
  return sheetRows(sheet, shared, maxRows);
}

/** The named parts. Their stated sizes bound what is unpacked. */
function unpack(
  file: Uint8Array,
  names: readonly string[],
): Record<string, Uint8Array | undefined> {
  let tooLarge = false;
  let parts: Record<string, Uint8Array>;
  try {
    parts = unzipSync(file, {
      filter: ({ name, originalSize }) => {
        if (!names.includes(name)) return false;
        if (originalSize <= MAX_PART_BYTES) return true;
        tooLarge = true;
        return false;
      },
    });
  } catch {
    throw refused(NOT_A_WORKBOOK);
  }
  if (tooLarge) {
    throw refused(
      "This workbook is too large once unpacked. Split the sheet and upload the parts one after another.",
    );
  }
  return parts;
}

interface XmlHandlers {
  open: (name: string, attributes: Record<string, string>) => void;
  close?: (name: string) => void;
  text?: (text: string) => void;
}

/** Tag names come without their namespace prefix. */
async function parseXml(bytes: Uint8Array | undefined, handlers: XmlHandlers) {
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
    await setImmediate();
  }
  parser.close();
}

async function firstSheet(
  parts: Record<string, Uint8Array | undefined>,
): Promise<string> {
  let sheetId: string | undefined;
  await parseXml(parts["xl/workbook.xml"], {
    open: (name, attributes) => {
      if (name !== "sheet" || sheetId !== undefined) return;
      const key = Object.keys(attributes).find((key) => key.endsWith(":id"));
      sheetId = key && attributes[key];
    },
  });
  let target: string | undefined;
  await parseXml(parts["xl/_rels/workbook.xml.rels"], {
    open: (name, { Id, Target }) => {
      if (name === "Relationship" && Id === sheetId) target = Target;
    },
  });
  if (!sheetId || !target) throw refused(NOT_A_WORKBOOK);
  return target.startsWith("/") ? target.slice(1) : `xl/${target}`;
}

async function sharedStrings(bytes: Uint8Array | undefined): Promise<string[]> {
  const strings: string[] = [];
  // A workbook without text cells, or with inline ones only, has none.
  if (!bytes) return strings;
  let current = "";
  let inText = false;
  let phonetic = false;
  await parseXml(bytes, {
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

async function sheetRows(
  bytes: Uint8Array,
  shared: readonly string[],
  maxRows: number,
): Promise<SheetRow[]> {
  const rows: SheetRow[] = [];
  let number = 0;
  let cells = new Map<number, Cell>();
  let column = -1;
  let type = "";
  let value = "";
  let formula = false;
  let reading = false;
  let phonetic = false;
  await parseXml(bytes, {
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
          if (column >= MAX_COLUMNS) break;
          const cell = cellOf({ type, value, formula }, shared);
          if (cell) cells.set(column, cell);
          break;
        }
        case "row":
          if (!cells.size) break;
          // The first row holds the titles.
          if (rows.length > maxRows) {
            throw refused(
              `This sheet has more than ${maxRows.toLocaleString("en-US")} rows. Split it and upload the parts one after another.`,
            );
          }
          rows.push({ number, cells });
      }
    },
  });
  return rows;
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
