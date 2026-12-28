import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { HttpException } from "@nestjs/common";
import { beforeAll, describe, expect, it } from "vitest";
import { readXlsx as readFor, type ReadFor } from "./read-xlsx";
import { writeXlsx } from "./xlsx";
import type { ReadOptions, SheetRow } from "./xlsx-reader";

const columns = [
  { title: "Id", width: 20 },
  { title: "Text", width: 40 },
];

let people = 0;
/** Reads a file for someone, by default a new person each time. */
const readXlsx = (
  file: Uint8Array,
  options: ReadOptions,
  { limitMs, ...reader }: Partial<ReadFor> & { limitMs?: number } = {},
) =>
  readFor(
    file,
    options,
    {
      userId: `person-${++people}`,
      signal: new AbortController().signal,
      ...reader,
    },
    { limitMs },
  );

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

    expect(plain(await readXlsx(file, { maxRows: 10 }))).toEqual([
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

    expect(await readXlsx(file, { maxRows: 10 })).toEqual([
      { number: 1, cells: new Map([[0, { text: "Id" }]]) },
      { number: 4, cells: new Map([[2, { text: "Bonjour" }]]) },
    ]);
  });

  it("tell a formula, a number, and an error from text", async () => {
    const file = workbook(
      '<row><c><f>1+1</f><v>2</v></c><c><v>45000</v></c><c t="e"><v>#REF!</v></c><c t="str"><v>words</v></c></row>',
    );

    expect(plain(await readXlsx(file, { maxRows: 10 }))).toEqual([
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
    await expect(readXlsx(file, { maxRows: 10 })).rejects.toThrow(
      "This file isn't an Excel workbook. Save the sheet as .xlsx and upload that file.",
    );
  });

  describe("made to do harm", () => {
    const MB = 1024 * 1024;
    const TOO_LARGE =
      "This workbook is too large once unpacked. Split the sheet and upload the parts one after another.";

    /** Writes a number into every directory entry and header of an archive. */
    function restate(file: Uint8Array, size: number) {
      const bytes = Buffer.from(file);
      for (const [signature, offset] of [
        [0x04034b50, 22],
        [0x02014b50, 24],
      ] as const) {
        const mark = Buffer.alloc(4);
        mark.writeUInt32LE(signature);
        for (let at = 0; (at = bytes.indexOf(mark, at)) >= 0; at += 4) {
          bytes.writeUInt32LE(size, at + offset);
        }
      }
      return bytes;
    }

    /** Reads a file, and says how long nothing else could run meanwhile. */
    async function reading(
      file: Uint8Array,
      options: Partial<ReadOptions> = {},
    ) {
      let longest = 0;
      let last = performance.now();
      const tick = () => {
        const now = performance.now();
        longest = Math.max(longest, now - last);
        last = now;
      };
      const timer = setInterval(tick, 5);
      const outcome = await readXlsx(file, {
        maxRows: 20_000,
        ...options,
      }).then(
        (rows) => `${rows.length} rows`,
        (error: Error) => error.message,
      );
      tick();
      clearInterval(timer);
      return { outcome, longest };
    }

    it.each([
      [
        "a part that states 100 bytes and unpacks to 512 MB",
        () =>
          restate(
            zipSync({ "xl/workbook.xml": new Uint8Array(512 * MB) }),
            100,
          ),
        TOO_LARGE,
      ],
      [
        "parts that are too large only together",
        () => {
          const text = " ".repeat(45 * MB);
          return workbook("", {
            "xl/sharedStrings.xml": `<sst>${text}</sst>`,
            "xl/worksheets/sheet1.xml": `<worksheet>${text}</worksheet>`,
            "xl/workbook.xml": `<workbook xmlns:r="r">${text}<sheets><sheet r:id="rId1"/></sheets></workbook>`,
          });
        },
        TOO_LARGE,
      ],
      [
        "one long text that many cells share",
        () =>
          workbook(
            `<row>${'<c t="s"><v>0</v></c>'.repeat(50)}</row>`.repeat(1000),
            {
              "xl/sharedStrings.xml": `<sst><si><t>${"a".repeat(MB)}</t></si></sst>`,
            },
          ),
        TOO_LARGE,
      ],
    ])(
      "is refused with %s, while the API goes on",
      async (_case, file, message) => {
        const { outcome, longest } = await reading(file());

        expect(outcome).toBe(message);
        expect(longest).toBeLessThan(500);
      },
      30_000,
    );

    const titled = (...titles: string[]) =>
      `<row>${titles.map((title) => `<c t="inlineStr"><is><t>${title}</t></is></c>`).join("")}</row>`;
    const numbers = (columns: number) =>
      `<row>${"<c><v>1</v></c>".repeat(columns)}</row>`.repeat(20_000);

    it("doesn't hold up the API with columns that nobody asked for", async () => {
      const file = workbook(titled("Id") + numbers(60));

      const { outcome, longest } = await reading(file, { columns: [/^Id$/] });

      expect(outcome).toBe("20001 rows");
      expect(longest).toBeLessThan(500);
    }, 30_000);

    it("doesn't hold up the API with a wanted title in every column", async () => {
      const file = workbook(titled(...Array(60).fill("Id")) + numbers(60));

      const { outcome, longest } = await reading(file, { columns: [/^Id$/] });

      expect(outcome).toBe("20001 rows");
      expect(longest).toBeLessThan(500);
    }, 30_000);

    it("is refused with more number cells than the limit", async () => {
      const { outcome, longest } = await reading(workbook(numbers(60)));

      expect(outcome).toBe(TOO_LARGE);
      expect(longest).toBeLessThan(500);
    }, 30_000);

    it("is refused when two parts have the same name", async () => {
      const file = Buffer.from(
        workbook("", { "xl/worksheets/sheet2.xml": "<worksheet/>" }),
      );
      const other = Buffer.from("sheet2.xml");
      for (let at = 0; (at = file.indexOf(other, at)) >= 0; at += 1) {
        file.write("sheet1.xml", at);
      }

      expect((await reading(file)).outcome).toMatch(
        /^This file isn't an Excel workbook/,
      );
    });

    it("is refused when reading takes too long", async () => {
      const file = await writeXlsx("Lines", columns, [["a", "b"]]);

      await expect(
        readXlsx(file, { maxRows: 10 }, { limitMs: 1 }),
      ).rejects.toThrow(TOO_LARGE);
    });

    it("doesn't keep the files after it waiting", async () => {
      const bomb = zipSync({ "xl/workbook.xml": new Uint8Array(200 * MB) });
      const file = await writeXlsx("Lines", columns, [["a", "b"]]);

      const outcomes = await Promise.all(
        [bomb, bomb, bomb, file].map((each) => reading(each)),
      );

      expect(outcomes.map(({ outcome }) => outcome)).toEqual([
        TOO_LARGE,
        TOO_LARGE,
        TOO_LARGE,
        "2 rows",
      ]);
    });

    it("counts the text of every sheet that is searched", async () => {
      // One text of 1 MB, five times in the first row of each of ten sheets.
      const row = `<row>${'<c t="s"><v>0</v></c>'.repeat(5)}</row>`;
      const ids = Array.from({ length: 10 }, (_, index) => index);
      const file = workbook("", {
        "xl/sharedStrings.xml": `<sst><si><t>${"a".repeat(MB)}</t></si></sst>`,
        "xl/workbook.xml": `<workbook xmlns:r="r"><sheets>${ids.map((id) => `<sheet r:id="s${id}"/>`).join("")}</sheets></workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships>${ids.map((id) => `<Relationship Id="s${id}" Target="s${id}.xml"/>`).join("")}</Relationships>`,
        ...Object.fromEntries(
          ids.map((id) => [
            `xl/s${id}.xml`,
            `<worksheet><sheetData>${row}</sheetData></worksheet>`,
          ]),
        ),
      });

      await expect(
        readXlsx(file, { maxRows: 10, titles: ["Id"] }),
      ).rejects.toThrow(TOO_LARGE);
    });
  });

  describe("sent by many people at once", () => {
    const BUSY =
      "Loreum is reading other uploads right now. Try again in a moment.";
    let file: Uint8Array;
    beforeAll(async () => {
      file = await writeXlsx("Lines", columns, [["a", "b"]]);
    });
    const read = (reader: Parameters<typeof readXlsx>[2] = {}) =>
      readXlsx(file, { maxRows: 10 }, reader).then(
        (rows) => rows.length,
        (error: HttpException) => [error.getStatus(), error.message],
      );
    /** Reads that fill both places, and as many more as may wait. */
    const fill = (waiting: number) =>
      Array.from({ length: 2 + waiting }, () => read());

    it("are refused while the most that may wait are waiting", async () => {
      const others = fill(8);

      expect(await read()).toEqual([503, BUSY]);

      expect(await Promise.all(others)).toEqual(Array(10).fill(2));
      expect(await read()).toBe(2);
    }, 60_000);

    it("are read one at a time for each person", async () => {
      const first = read({ userId: "odalys" });

      expect(await read({ userId: "odalys" })).toEqual([
        429,
        "Another file of yours is still being read. Wait for it to finish, then try again.",
      ]);

      expect(await first).toBe(2);
      expect(await read({ userId: "odalys" })).toBe(2);
    });

    it("are dropped when they waited too long, which counts in the time limit", async () => {
      const others = fill(0);

      expect(await read({ limitMs: 20 })).toEqual([503, BUSY]);

      await Promise.all(others);
    });

    it("are dropped when their request closes, and make room", async () => {
      const closing = new AbortController();
      const others = fill(7);
      const dropped = read({ userId: "odalys", signal: closing.signal });
      expect(await read()).toEqual([503, BUSY]);

      closing.abort();

      expect(await dropped).toEqual([400, "The upload stopped."]);
      expect(await read({ userId: "odalys" })).toBe(2);
      await Promise.all(others);
    }, 60_000);
  });

  describe("with several sheets", () => {
    const sheet = (...cells: string[]) =>
      `<worksheet><sheetData><row>${cells.map((text) => `<c t="inlineStr"><is><t>${text}</t></is></c>`).join("")}</row></sheetData></worksheet>`;
    const several = (first: string, second: string) =>
      workbook("", {
        "xl/workbook.xml":
          '<workbook xmlns:r="r"><sheets><sheet r:id="a"/><sheet r:id="b"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels":
          '<Relationships><Relationship Id="b" Target="worksheets/sheet2.xml"/><Relationship Id="a" Target="/xl/worksheets/sheet1.xml"/></Relationships>',
        "xl/worksheets/sheet1.xml": first,
        "xl/worksheets/sheet2.xml": second,
      });
    const read = async (file: Uint8Array) =>
      plain(await readXlsx(file, { maxRows: 10, titles: ["Id", "Text"] }));

    it("give the one with the wanted titles, wherever it is", async () => {
      const wanted = sheet("Text", "Notes", "Id");
      const rows = [[1, { text: "Text" }, { text: "Notes" }, { text: "Id" }]];

      expect(await read(several(sheet("Summary"), wanted))).toEqual(rows);
      expect(await read(several(wanted, sheet("Id")))).toEqual(rows);
    });

    it("give the first one when none has them", async () => {
      expect(await read(several(sheet("Id"), sheet("Notes")))).toEqual([
        [1, { text: "Id" }],
      ]);
    });
  });

  it("give only the wanted columns below the titles", async () => {
    const file = await writeXlsx(
      "Lines",
      ["Notes", "Id", "Text"].map((title) => ({ title, width: 10 })),
      [
        ["mine", "a1", "Hello"],
        ["only a note", "", ""],
      ],
    );

    expect(
      await readXlsx(file, { maxRows: 10, columns: [/^Id$/, /^Text$/] }),
    ).toEqual([
      {
        number: 1,
        cells: new Map([
          [0, { text: "Notes" }],
          [1, { text: "Id" }],
          [2, { text: "Text" }],
        ]),
      },
      {
        number: 2,
        cells: new Map([
          [1, { text: "a1" }],
          [2, { text: "Hello" }],
        ]),
      },
    ]);
  });

  it("are refused when they have more rows than the limit", async () => {
    const file = await writeXlsx("Lines", columns, [["a"], ["b"], ["c"]]);

    await expect(readXlsx(file, { maxRows: 2 })).rejects.toThrow(
      "This sheet has more than 2 rows.",
    );
    expect(await readXlsx(file, { maxRows: 3 })).toHaveLength(4);
  });
});
