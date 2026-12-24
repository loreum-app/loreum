import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readXlsx, writeXlsx, type SheetRow } from "./xlsx";

const columns = [
  { title: "Id", width: 20 },
  { title: "Text", width: 40 },
];

const plain = (rows: SheetRow[]) =>
  rows.map(({ number, cells }) => [number, ...cells.values()]);

/** A workbook whose sheet, and other parts, are given as XML. */
function workbook(sheet: string, parts: Record<string, string> = {}) {
  const files = {
    "xl/workbook.xml":
      '<workbook xmlns:r="r"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
    ...parts,
  };
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([path, text]) => [path, strToU8(text)]),
    ),
  );
}

describe("Spreadsheet files", () => {
  it.each([
    ["accents", "Où est passée l'épée ? Straße, žluťoučký"],
    ["right-to-left text", "مرحبا يا {player}، أين المفتاح؟"],
    ["an emoji", "Fine 🙂"],
    ["a line that begins with =", "=SUM(1;2) is what the terminal says"],
    ["a line that begins with +", "+3 to courage"],
    ["a line that begins with -", "-No. Never."],
    ["a line that begins with @", "@captain, come in"],
    ["markup", `<b>"Stop" & 'listen'</b>`],
    ["line breaks and spaces at the ends", "  One\n\ttwo  "],
    ["text that looks like an escape", "_x0041_ and _x000D_"],
    ["a control character", "bell\u0007"],
  ])("keep %s", async (_case, text) => {
    const file = await writeXlsx("Lines", columns, [["a1", text]]);

    expect(plain(await readXlsx(file, 10))).toEqual([
      [1, { text: "Id" }, { text: "Text" }],
      [2, { text: "a1" }, { text }],
    ]);
  });

  it("hold every cell as text, so no line becomes a formula", async () => {
    const file = await writeXlsx("Lines", columns, [["a1", "=1+1"]]);
    const sheet = strFromU8(unzipSync(file)["xl/worksheets/sheet1.xml"]!);

    expect(sheet).toContain(
      '<c r="B2" s="0" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>',
    );
    expect(sheet).not.toContain("<f");
  });

  it("are read when another program saved them with shared strings", async () => {
    const file = workbook(
      '<row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="4"><c r="C4" t="s"><v>1</v></c></row>',
      {
        "xl/sharedStrings.xml":
          "<sst><si><t>Id</t></si><si><r><t>Bon</t></r><r><t>jour</t></r><rPh><t>ignored</t></rPh></si></sst>",
      },
    );

    expect(await readXlsx(file, 10)).toEqual([
      { number: 1, cells: new Map([[0, { text: "Id" }]]) },
      { number: 4, cells: new Map([[2, { text: "Bonjour" }]]) },
    ]);
  });

  it("tell a formula, a number, and an error from text", async () => {
    const file = workbook(
      '<row><c><f>1+1</f><v>2</v></c><c><v>45000</v></c><c t="e"><v>#REF!</v></c><c t="str"><v>words</v></c></row>',
    );

    expect(plain(await readXlsx(file, 10))).toEqual([
      [
        1,
        { problem: "formula" },
        { problem: "number" },
        { problem: "error" },
        { text: "words" },
      ],
    ]);
  });

  it.each([
    ["isn't an archive", strToU8("Id,Text\na1,Hello")],
    ["is another kind of archive", zipSync({ "a.txt": strToU8("a") })],
    [
      "declares a document type",
      workbook("", {
        "xl/worksheets/sheet1.xml":
          '<!DOCTYPE a [<!ENTITY x "y">]><worksheet/>',
      }),
    ],
    [
      "has broken XML",
      workbook("", { "xl/worksheets/sheet1.xml": "<worksheet><row>" }),
    ],
  ])("are refused when the file %s", async (_case, file) => {
    await expect(readXlsx(file, 10)).rejects.toThrow(
      "This file isn't an Excel workbook. Save the sheet as .xlsx and upload that file.",
    );
  });

  it("are refused when a part unpacks to more than the limit", async () => {
    const file = zipSync({
      "xl/workbook.xml": new Uint8Array(61 * 1024 * 1024),
    });

    expect(file.length).toBeLessThan(1024 * 1024);
    await expect(readXlsx(file, 10)).rejects.toThrow(
      "This workbook is too large once unpacked.",
    );
  });

  it("are refused when they have more rows than the limit", async () => {
    const file = await writeXlsx("Lines", columns, [["a"], ["b"], ["c"]]);

    await expect(readXlsx(file, 2)).rejects.toThrow(
      "This sheet has more than 2 rows.",
    );
    expect(await readXlsx(file, 3)).toHaveLength(4);
  });
});
