import { setImmediate } from "node:timers/promises";
import { ZipStream } from "../projects/export/zip-stream";

/*
 * Writes the one kind of spreadsheet that Loreum gives people: tables of text
 * in an .xlsx file. Every cell is written as text, so a line that begins with
 * = + - or @ is never a formula, and keeps its first letter. read-xlsx.ts
 * reads one.
 */

export interface SheetColumn {
  title: string;
  /** In characters. */
  width: number;
  rightToLeft?: boolean;
}

/** How many rows are written before other requests get a turn. */
const ROWS_AT_ONCE = 500;

/** The media type of the file. */
export const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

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

/** One sheet of a workbook. Its first row holds the titles of the columns. */
export interface SheetToWrite {
  name: string;
  columns: readonly SheetColumn[];
  rows: AsyncIterable<readonly string[]> | Iterable<readonly string[]>;
}

/** The parts that describe a workbook with these sheets. */
function partsOf(sheets: readonly SheetToWrite[]): Record<string, string> {
  const each = (xml: (number: number, name: string) => string) =>
    sheets.map(({ name }, index) => xml(index + 1, name)).join("");
  return {
    "[Content_Types].xml": `${XML}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/>${each((number) => `<Override PartName="/xl/worksheets/sheet${number}.xml" ContentType="${TYPE}.worksheet+xml"/>`)}<Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/></Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/_rels/workbook.xml.rels": `${XML}<Relationships xmlns="${NS}/package/2006/relationships">${each((number) => `<Relationship Id="rId${number}" Type="${REL}/worksheet" Target="worksheets/sheet${number}.xml"/>`)}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": STYLES,
    "xl/workbook.xml": `${XML}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>${each((number, name) => `<sheet name="${escaped(name)}" sheetId="${number}" r:id="rId${number}"/>`)}</sheets></workbook>`,
  };
}

/** Writes a workbook with one sheet, whose first row holds the titles. */
export const writeXlsx = (
  name: SheetToWrite["name"],
  columns: SheetToWrite["columns"],
  rows: SheetToWrite["rows"],
): Promise<Buffer> => writeWorkbook([{ name, columns, rows }]);

/**
 * Writes a workbook with these sheets. Excel wants their names to differ, to
 * have 31 characters at most, and to hold none of [ ] : * ? / \.
 */
export async function writeWorkbook(
  sheets: readonly SheetToWrite[],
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
  for (const [path, text] of Object.entries(partsOf(sheets))) {
    await zip.file(path, text);
  }
  for (const [index, sheet] of sheets.entries()) {
    await writeSheet(zip, `xl/worksheets/sheet${index + 1}.xml`, sheet);
  }
  await zip.end();
  return Buffer.concat(chunks);
}

async function writeSheet(
  zip: ZipStream,
  path: string,
  { columns, rows }: SheetToWrite,
): Promise<void> {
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
  const sheet = zip.open(path);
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
}

/** "A" for 0, "AA" for 26. */
function letters(index: number): string {
  const rest = Math.floor(index / 26);
  return (
    (rest ? letters(rest - 1) : "") + String.fromCharCode(65 + (index % 26))
  );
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
