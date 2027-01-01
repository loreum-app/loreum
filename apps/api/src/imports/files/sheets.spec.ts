import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { readCsv } from "./csv";
import type { Sheet } from "./sheet";
import { readWorkbook } from "./xlsx";

/** Each row as its number and its cells, "!" for an error. */
const shown = (sheet: Sheet | undefined) =>
  sheet?.rows.map(({ number, cells }) => [
    number,
    ...[...cells].map(
      ([column, cell]) => `${column}:${"text" in cell ? cell.text : "!"}`,
    ),
  ]);

describe("readCsv", () => {
  it("reads quoted cells with separators, quotes, and line breaks, and numbers rows as a spreadsheet does", () => {
    const file =
      'Name,About\r\n\r\nMara,"A pilot, ""the best""\r\nof all"\r\nDock,\r\n';
    expect(shown(readCsv(strToU8(file), 10))).toEqual([
      [1, "0:Name", "1:About"],
      [3, "0:Mara", '1:A pilot, "the best"\nof all'],
      [4, "0:Dock"],
    ]);
  });

  it.each([";", "\t"])("finds the separator %j", (separator) => {
    const file = `Name${separator}Role, in full\nMara${separator}Pilot`;
    expect(shown(readCsv(strToU8(file), 10))).toEqual([
      [1, "0:Name", "1:Role, in full"],
      [2, "0:Mara", "1:Pilot"],
    ]);
  });

  it("reads the encodings that Excel writes", () => {
    const utf16 = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from("Naïve", "utf16le"),
    ]);
    const windows = Buffer.from("Naïve", "latin1");
    const utf8 = Buffer.from("\ufeffNaïve", "utf8");
    for (const file of [utf16, windows, utf8]) {
      expect(shown(readCsv(file, 10))).toEqual([[1, "0:Naïve"]]);
    }
  });

  it("refuses more rows than it is allowed to read, not counting the headings", () => {
    expect(readCsv(strToU8("Name\nA\nB"), 2).rows).toHaveLength(3);
    expect(() => readCsv(strToU8("Name\nA\nB\nC"), 2)).toThrow(
      "can have up to 2 rows",
    );
  });
});

const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** A workbook whose sheets hold the given rows, as XML. */
function workbook(
  sheets: Record<string, string>,
  extra: Record<string, string> = {},
) {
  const names = Object.keys(sheets);
  const files: Record<string, string> = {
    "xl/workbook.xml": `<workbook xmlns:r="${REL}"><workbookPr/><sheets>${names
      .map(
        (name, n) =>
          `<sheet name="${name}" r:id="r${n}"${name.startsWith("Hidden") ? ' state="hidden"' : ""}/>`,
      )
      .join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${names
      .map(
        (_, n) =>
          `<Relationship Id="r${n}" Type="${REL}/worksheet" Target="worksheets/s${n}.xml"/>`,
      )
      .join("")}</Relationships>`,
    ...extra,
  };
  names.forEach((name, n) => {
    files[`xl/worksheets/s${n}.xml`] =
      `<worksheet><sheetData>${sheets[name]}</sheetData></worksheet>`;
  });
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([path, text]) => [path, strToU8(text)]),
    ),
  );
}

describe("readWorkbook", () => {
  const read = (bytes: Uint8Array, maxRows = 10) =>
    readWorkbook(bytes, "world.xlsx", maxRows);

  it("reads every sheet that holds something, and says which are hidden", async () => {
    const cell = (text: string) =>
      `<row r="1"><c r="A1" t="inlineStr"><is><t>${text}</t></is></c></row>`;
    const sheets = await read(
      workbook({
        Characters: cell("Name"),
        "Hidden plans": cell("Title"),
        Empty: "",
      }),
    );
    expect(sheets.map((s) => [s.name, s.hidden, shown(s)])).toEqual([
      ["Characters", false, [[1, "0:Name"]]],
      ["Hidden plans", true, [[1, "0:Title"]]],
    ]);
  });

  it("reads shared text, numbers, dates, times, percentages, checks, formula results, and errors as text", async () => {
    const styles =
      '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="d\\ mmm\\ yyyy"/><numFmt numFmtId="165" formatCode="0.0&quot; days&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="20"/><xf numFmtId="10"/><xf numFmtId="165"/><xf numFmtId="22"/></cellXfs></styleSheet>';
    const cells = [
      '<c r="A4"><v>0.30000000000000004</v></c>',
      '<c r="B4" s="1"><v>45292</v></c>',
      '<c r="C4" s="2"><v>0.75</v></c>',
      '<c r="D4" s="3"><v>0.25</v></c>',
      '<c r="E4" t="b"><v>1</v></c>',
      '<c r="F4" t="str"><f>A1&amp;B1</f><v>joined</v></c>',
      '<c r="G4" t="e"><v>#REF!</v></c>',
      '<c r="H4" s="4"><v>12</v></c>',
      '<c r="I4" s="5"><v>45292.5</v></c>',
      '<c r="AB4" t="s"><v>0</v></c>',
    ];
    const [sheet] = await read(
      workbook(
        { Data: `<row r="4">${cells.join("")}</row>` },
        {
          "xl/styles.xml": styles,
          "xl/sharedStrings.xml": "<sst><si><t>shared</t></si></sst>",
        },
      ),
    );
    expect(shown(sheet)).toEqual([
      [
        4,
        "0:0.3",
        "1:2024-01-01",
        "2:18:00",
        "3:25%",
        "4:yes",
        "5:joined",
        "6:!",
        "7:12",
        "8:2024-01-01 12:00",
        "27:shared",
      ],
    ]);
  });

  it("counts the rows of all sheets together", async () => {
    const rows = (count: number) =>
      Array.from(
        { length: count },
        (_, n) => `<row r="${n + 1}"><c><v>1</v></c></row>`,
      ).join("");
    const bytes = workbook({ One: rows(3), Two: rows(3) });
    expect(await read(bytes, 4)).toHaveLength(2);
    await expect(read(bytes, 3)).rejects.toThrow("can have up to 3 rows");
  });

  it("gives one sheet of Loreum's instructions a limit of its own, and counts any other", async () => {
    const guide = (count: number) =>
      Array.from(
        { length: count },
        () =>
          '<row><c t="inlineStr"><is><t>Loreum import instructions</t></is></c></row>',
      ).join("");
    const records = "<row><c><v>1</v></c></row>".repeat(3);
    // Wherever it stands, and however full the import is.
    expect(
      await read(workbook({ Records: records, Guide: guide(10_001) }), 2),
    ).toHaveLength(2);
    await expect(read(workbook({ Guide: guide(10_002) }), 2)).rejects.toThrow(
      "can have up to 2 rows",
    );
    await expect(
      read(workbook({ Guide: guide(5), Copy: guide(4) }), 2),
    ).rejects.toThrow("can have up to 2 rows");
    await expect(
      read(workbook({ Guide: guide(5), Copy: guide(3), Records: records }), 2),
    ).rejects.toThrow("can have up to 2 rows");
  });

  it("refuses a small workbook whose cells share one long text", async () => {
    const row = `<row>${'<c t="s"><v>0</v></c>'.repeat(50)}</row>`;
    const bytes = workbook(
      { One: row },
      {
        "xl/sharedStrings.xml": `<sst><si><t>${"a".repeat(1_000_000)}</t></si></sst>`,
      },
    );
    expect(bytes.byteLength).toBeLessThan(10_000);
    await expect(read(bytes)).rejects.toThrow(
      "too large to open. Move some of its rows or sheets",
    );
  });

  it("refuses a workbook that declares entities, and files of another kind", async () => {
    const entities = workbook(
      { One: "" },
      { "xl/sharedStrings.xml": '<!DOCTYPE x [<!ENTITY a "b">]><sst/>' },
    );
    const vault = zipSync({ "Note.md": strToU8("text") });
    for (const bytes of [entities, vault]) {
      await expect(read(bytes)).rejects.toThrow("isn't an Excel workbook");
    }
  });
});
