import { describe, expect, it } from "vitest";
import { workTime } from "../../test/work-time";
import { strToU8 } from "fflate";
import { readSpreadsheets } from "./spreadsheet";
import type { ImportTableChoice } from "@loreum/types";

const read = (
  files: Record<string, string>,
  choices: Record<string, ImportTableChoice> = {},
  maxRecords = 100,
  typeNames: string[] = [],
) =>
  readSpreadsheets(
    Object.entries(files).map(([name, text]) => ({
      name,
      bytes: strToU8(text),
    })),
    choices,
    { maxRecords, typeNames },
  );

describe("readSpreadsheets", () => {
  it("refuses more than 200 sheets, or more than 3,000 columns in all", async () => {
    const sheets = (count: number, columns: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, n) => [
          `s${n}.csv`,
          `${["Name", ...Array.from({ length: columns - 1 }, (_, c) => `C${c}`)].join()}\nMara`,
        ]),
      );
    const TOO_MANY =
      "These spreadsheets have too many sheets or columns for one import. Split them into smaller imports.";

    expect((await read(sheets(200, 15), {}, 5_000)).tables).toHaveLength(200);
    await expect(read(sheets(201, 1), {}, 5_000)).rejects.toThrow(TOO_MANY);
    await expect(read(sheets(31, 100), {}, 5_000)).rejects.toThrow(TOO_MANY);
  });

  it("doesn't hide the rows of a file for a name that is one of the world's types", async () => {
    const files = {
      "Secret Societies.csv": "Name,Secret\nThe Gulls,\nEmber,yes",
    };
    const hidden = async (typeNames: string[]) =>
      (await read(files, {}, 100, typeNames)).records.map((r) => [
        r.name,
        r.secret,
      ]);
    expect(await hidden(["Secret Societies"])).toEqual([
      ["The Gulls", false],
      ["Ember", true],
    ]);
    expect(await hidden(["Secret Society"])).toEqual([
      ["The Gulls", true],
      ["Ember", true],
    ]);
  });

  it("matches columns by their headings, and keeps the others as fields", async () => {
    const { records, tables, warnings } = await read({
      "weapons.csv": [
        "Damage,Name,Tags,Also known as,Description,GM notes,Secret",
        '12,Gullwing,"blade, rare","The Beak; Old Tom",A curved blade.,Cursed.,no',
        "7,Oar,,,,,yes",
      ].join("\n"),
    });
    expect(tables).toEqual([
      expect.objectContaining({
        id: "t1",
        file: "weapons.csv",
        sheet: null,
        kind: "TYPE:Weapon",
        rowCount: 2,
      }),
    ]);
    expect(
      tables[0]!.columns.map((c) => [c.heading, c.use, c.samples]),
    ).toEqual([
      ["Damage", "field", ["12", "7"]],
      ["Name", "name", ["Gullwing", "Oar"]],
      ["Tags", "tags", ["blade, rare"]],
      ["Also known as", "otherNames", ["The Beak; Old Tom"]],
      ["Description", "description", ["A curved blade."]],
      ["GM notes", "secrets", ["Cursed."]],
      ["Secret", "secret", ["no", "yes"]],
    ]);
    expect(records).toEqual([
      expect.objectContaining({
        key: "t1r2",
        kind: "TYPE:Weapon",
        name: "Gullwing",
        place: { file: "weapons.csv", row: 2 },
        secret: false,
        text: "A curved blade.",
        secrets: "Cursed.",
        otherNames: ["The Beak", "Old Tom"],
        tags: ["blade", "rare"],
        fields: [{ label: "Damage", value: "12" }],
      }),
      expect.objectContaining({ name: "Oar", secret: true }),
    ]);
    expect(warnings).toEqual([]);
  });

  it("uses the author's kind and columns", async () => {
    const { records } = await read(
      { "data.csv": "Who,What\nMara,Pilot" },
      { t1: { kind: "LOCATION", columns: { 0: "summary", 1: "name" } } },
    );
    expect(records).toEqual([
      expect.objectContaining({
        kind: "LOCATION",
        name: "Pilot",
        summary: "Mara",
      }),
    ]);
  });

  it.each([
    ["Player Characters.csv", "CHARACTER"],
    ["my_places.csv", "LOCATION"],
    ["Potions.csv", "TYPE:Potion"],
    ["Sheet1.csv", "CHARACTER"],
  ])("reads %s as %s", async (file, kind) => {
    const { tables } = await read({ [file]: "Name\nOne" });
    expect(tables[0]!.kind).toBe(kind);
  });

  it.each([
    ["Secret", "ask me", true],
    ["Secret", "", false],
    ["Published", "no", true],
    ["Published", "yes", false],
    ["Draft", "yes", true],
    ["Draft", "no", false],
    ["Status", "draft", true],
    ["Visibility", "private", true],
    ["Known to players", "no", true],
    ["Entwurf", "ja", true],
  ])("with %s set to %j, is secret: %s", async (heading, value, secret) => {
    const { records } = await read({
      "a.csv": `Name,${heading}\nOne,${value}\nTwo,x`,
    });
    expect(records[0]!.secret).toBe(secret);
  });

  it("keeps the words of a Spoiler column, as a secret", async () => {
    const { records } = await read({
      "a.csv": "Name,Spoiler\nMira,She dies\nTomas,",
    });
    expect(records[0]).toMatchObject({ secret: true, text: "", fields: [] });
    expect(records[0]!.secrets).toContain("She dies");
    expect(records[1]).toMatchObject({ secret: false, secrets: "" });
  });

  it("names the rows that a column with an unclear mark hides, for each sheet", async () => {
    const { warnings } = await read({
      "a.csv": `Name,Spoiler\n${Array.from({ length: 7 }, (_, n) => `P${n},Dies`).join("\n")}`,
      "b.csv": "Name,Spoiler\nTomas,\nMira,She lies",
    });
    const hidden = 'The column "Spoiler" may mean a secret, so';
    expect(warnings).toEqual([
      {
        place: { file: "a.csv" },
        message: `${hidden} 7 records (rows 2, 3, 4, 5, 6, and 2 more) are hidden. You can untick Hidden under Records.`,
      },
      {
        place: { file: "b.csv", row: 3 },
        message: `${hidden} this record is hidden. You can untick Hidden under Records.`,
      },
    ]);
  });

  it("imports comments as notes, unless the author chooses Secrets", async () => {
    const files = { "a.csv": "Name,Comments\nMira,Kill her off" };
    const { records, tables } = await read(files);
    expect(tables[0]!.columns[1]!.use).toBe("notes");
    expect(records[0]).toMatchObject({ notes: "Kill her off", secrets: "" });
    const chosen = await read(files, { t1: { columns: { 1: "secrets" } } });
    expect(chosen.records[0]).toMatchObject({
      notes: "",
      secrets: "Kill her off",
    });
  });

  it.each(["constructor", "__proto__"])(
    "reads a column named %s as a field",
    async (heading) => {
      const { records } = await read({ "a.csv": `Name,${heading}\nMira,Bob` });
      expect(records[0]!.fields).toEqual([{ label: heading, value: "Bob" }]);
    },
  );

  it("leaves out rows without a name, and names the row", async () => {
    const { records, warnings } = await read({
      "people.csv": "Name,Age\nMara,34\n,20",
    });
    expect(records).toHaveLength(1);
    expect(warnings).toEqual([
      {
        place: { file: "people.csv", row: 3 },
        message: "This row has no name, so it was left out.",
      },
    ]);
  });

  it("removes HTML from texts, and hides what a comment holds", async () => {
    const { records } = await read({
      "people.csv":
        'Name,Description,Notes\nMara,"<b>Bold</b><script>x</script>","Late <!-- a spy -->"',
    });
    const { text, notes, sections } = records[0]!;
    expect(notes).toContain("Late");
    expect(sections.map((s) => s.body)).toEqual(["a spy"]);
    expect(text).toBe(`**Bold**\n\n<!-- loreum:section ${sections[0]!.id} -->`);
  });

  it("hides chat spoilers in texts and fields, and a row whose name has a mark", async () => {
    const { records } = await read({
      "a.csv":
        "Name,Description,Ship\nMira,A cook. ||A spy.||,Tern ||stolen||\nTomas (draft),x,",
    });
    expect(records[0]).toMatchObject({
      secret: false,
      sections: [{ body: "A spy." }],
      fields: [{ label: "Ship", value: expect.stringMatching(/^Tern\s*$/) }],
    });
    expect(records[0]!.text).not.toContain("spy");
    expect(records[0]!.secrets).toContain("stolen");
    expect(records[1]!.secret).toBe(true);
  });

  it("says so when there is nothing under the headings", async () => {
    await expect(read({ "a.csv": "Name,Age" })).rejects.toThrow("no rows");
  });

  it("keeps every hidden part of a cell with very many in little time", async () => {
    const before = workTime();
    const { warnings } = await read({
      "a.csv": `Name,Eyes\nMara,"${"%%a%%".repeat(100_000)}"`,
    });
    expect(workTime() - before).toBeLessThan(5_000);
    // All of them together are more than a record can hold.
    expect(warnings[0]!.message).toContain("Mara is too long to import");
  });
});
