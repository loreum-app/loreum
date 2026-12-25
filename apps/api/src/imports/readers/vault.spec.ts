import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { linkTo, pictureMark, type ProposedRecord } from "../proposal";
import { openTree } from "./file-tree";
import { readVault } from "./vault";

const PNG = new Uint8Array([137, 80, 78, 71]);

async function read(
  files: Record<string, string | Uint8Array>,
  maxRecords = 100,
) {
  const zip = zipSync(
    Object.fromEntries(
      Object.entries(files).map(([path, contents]) => [
        path,
        typeof contents === "string" ? strToU8(contents) : contents,
      ]),
    ),
  );
  const kept: number[] = [];
  const proposal = await readVault(
    await openTree([{ name: "vault.zip", bytes: zip }]),
    {
      maxRecords,
      keepPicture: (number) => {
        kept.push(number);
        return Promise.resolve();
      },
    },
  );
  const record = (name: string): ProposedRecord => {
    const found = proposal.records.find((r) => r.name === name);
    if (!found) throw new Error(`No record named ${name}`);
    return found;
  };
  return { ...proposal, kept, record };
}

/** The text with each marker as "{hidden words}". */
const shown = ({ text, sections }: ProposedRecord) =>
  sections.reduce(
    (all, { id, body }) =>
      all.replace(`<!-- loreum:section ${id} -->`, `{${body}}`),
    text,
  );

describe("readVault", () => {
  it("turns folders, properties, headings, tags, and other names into a record", async () => {
    const { record, warnings } = await read({
      "World/Characters/Mara Voss.md": [
        "---",
        "aliases: [The Gull, mara voss]",
        "tags: [pilot, crew/deck]",
        "species: Human",
        "age: 34",
        "ship: '[[Tern]]'",
        "wanted: true",
        "created: 2026-01-01",
        "---",
        "# Mara Voss",
        "Flies for #smugglers.",
        "",
        "#dock",
        "",
        "## Backstory",
        "Born at sea.",
        "### Youth",
        "Alone.",
        "## Habits",
        "Whistles.",
      ].join("\n"),
      "World/Ships/Tern.md": "A fast ship.",
      "World/.obsidian/app.json": "{}",
    });

    expect(record("Mara Voss")).toMatchObject({
      kind: "CHARACTER",
      group: "Characters",
      place: { file: "Characters/Mara Voss.md" },
      secret: false,
      text: "Flies for #smugglers.\n\n## Habits\nWhistles.",
      backstory: "Born at sea.\n### Youth\nAlone.",
      otherNames: ["The Gull"],
      tags: ["pilot", "crew/deck", "smugglers", "dock"],
      fields: [
        { label: "species", value: "Human" },
        { label: "age", value: "34" },
        { label: "ship", value: linkTo(record("Tern").key) },
        { label: "wanted", value: "yes" },
      ],
    });
    expect(warnings).toEqual([]);
  });

  it.each([
    ["type: Weapon", "Notes", "TYPE:Weapon"],
    ["type: deity", "Notes", "TYPE:Deity"],
    ["type: npc", "Notes", "CHARACTER"],
    ["x: y", "03 - Factions/Old", "ORGANIZATION"],
    ["x: y", "Cooking", "ARTICLE"],
  ])("with %s in %s, makes a %s", async (property, folder, kind) => {
    const { records } = await read({
      [`${folder}/One.md`]: `---\n${property}\n---\ntext`,
      "Root.md": "",
    });
    expect(records[0]!.kind).toBe(kind);
  });

  it("keeps links between notes, whichever way they are written", async () => {
    const { record } = await read({
      "Places/Dock.md": "x",
      "Old/Dock.md": "x",
      "Places/Guide.md": [
        "[[Dock]], [[Old/Dock|the old one]], [[dock#History|its past]],",
        "[here](Dock.md), [there](../Old/Dock.md#top), [web](https://example.com),",
        "[[Nowhere]], [[Far/Away|gone]], ![[Dock]], `[[Dock]]`",
      ].join("\n"),
    });
    const { records } = await read({ "a.md": "" });
    expect(records).toHaveLength(1);
    const guide = record("Guide").text;
    const [near, old] = ["n1", "n2"];
    expect(guide).toBe(
      [
        `${linkTo(near!)}, ${linkTo(old!, "the old one")}, ${linkTo(near!, "its past")},`,
        `${linkTo(near!, "here")}, ${linkTo(old!, "there")}, [web](https://example.com),`,
        `[[Nowhere]], [[Away|gone]], ${linkTo(near!)}, \`[[Dock]]\``,
      ].join("\n"),
    );
  });

  it("keeps the pictures that notes show, and fetches none", async () => {
    const { record, pictures, kept, warnings } = await read({
      "People/Mara.md":
        "---\nportrait: '[[mara.png]]'\n---\n![[dock.png|300]] ![At sea](../art/sea%20view.jpg) ![Far](https://example.com/x.png) ![[lost.png]]",
      "art/mara.png": PNG,
      "art/dock.png": PNG,
      "art/sea view.jpg": PNG,
      "art/unused.png": PNG,
    });
    expect(record("Mara").pictures).toEqual([0]);
    expect(record("Mara").text).toBe(
      `${pictureMark(1, "")} ${pictureMark(2, "At sea")} [Far](https://example.com/x.png)`,
    );
    expect(pictures.map((p) => p.file)).toEqual([
      "art/mara.png",
      "art/dock.png",
      "art/sea view.jpg",
    ]);
    expect(kept).toEqual([0, 1, 2]);
    expect(warnings.map((w) => w.message)).toEqual([
      "The picture lost.png isn't in the files.",
      expect.stringContaining("became a link"),
    ]);
  });

  it("hides comments, secret boxes, and what is under secret headings", async () => {
    const { record } = await read({
      "Dock.md": [
        "Open %%a comment%% words <!-- another -->",
        "",
        "> [!secret] The hatch",
        "> Under [[Dock]].",
        "",
        "> [!note] Hours",
        "> All day",
        "",
        "## GM notes",
        "The keeper lies. %%twice%%",
        "### Why",
        "Money.",
        "## Trade",
        "Fish.",
      ].join("\n"),
    });
    const text = shown(record("Dock"));
    expect(text).toBe(
      [
        "Open  words",
        "{a comment}",
        "{another}",
        `{**The hatch**\n\nUnder ${linkTo("n1")}.}`,
        "> **Hours**\n>\n> All day",
        "{## GM notes\nThe keeper lies. twice\n### Why\nMoney.}",
        "## Trade\nFish.",
      ].join("\n\n"),
    );
    const open = record("Dock").text;
    for (const hidden of ["comment", "another", "hatch", "keeper", "Money"]) {
      expect(open).not.toContain(hidden);
    }
  });

  it.each([
    ["---\nsecret: true\n---\nx", "Notes", true],
    ["---\nsecret: no\n---\nx", "Notes", false],
    ["---\nsecret: ask Ana\n---\nx", "Notes", true],
    ["---\npublish: false\n---\nx", "Notes", true],
    ["---\npublish: true\n---\nx", "Notes", false],
    ["---\ntags: [gm]\n---\nx", "Notes", true],
    ["x #secret", "Notes", true],
    ["x", "GM/Plans", true],
    ["---\nsecret: [\n---\nx", "Notes", true],
    ["x", "Notes", false],
  ])("reads %j in %s as secret: %s", async (text, folder, secret) => {
    const { records } = await read({ [`${folder}/One.md`]: text, "Z.md": "" });
    expect(records[0]!.secret).toBe(secret);
  });

  it("keeps a property for the GM out of the fields", async () => {
    const { record } = await read({
      "Mara.md": "---\nGM notes: Has the key.\nage: 34\n---\nA pilot.",
    });
    expect(record("Mara").secrets).toBe("**GM notes**\n\nHas the key.");
    expect(record("Mara").fields).toEqual([{ label: "age", value: "34" }]);
  });

  it("keeps properties that can't be read in the text, and says so", async () => {
    const { records, warnings } = await read({ "One.md": "---\na: [\n---\nx" });
    expect(records[0]!.text).toBe("```\na: [\n```\n\nx");
    expect(warnings).toEqual([
      {
        place: { file: "One.md" },
        message: expect.stringContaining("can't be read"),
      },
    ]);
  });

  it("makes names safe for links, and keeps the file's name findable", async () => {
    const long = "A".repeat(120);
    const { records, warnings } = await read({
      "One.md": '---\ntitle: "Mara | [[Voss]]"\n---\n',
      [`${long}.md`]: "",
    });
    expect(records.map((r) => [r.name, r.otherNames])).toEqual([
      ["Mara - Voss", ["One"]],
      [`${"A".repeat(99)}…`, []],
    ]);
    expect(warnings).toHaveLength(2);
  });

  it("names what it leaves out", async () => {
    const { records, warnings } = await read({
      "Note.md": "a<script>x()</script>",
      "Templates/New.md": "{{title}}",
      "Board.canvas": "{}",
      "Long.md": "word ".repeat(30_000),
    });
    expect(records.map((r) => r.name)).toEqual(["Note"]);
    expect(warnings.map((w) => [w.place.file, w.message])).toEqual([
      ["Templates", expect.stringContaining("1 note")],
      [".canvas", "1 file of this kind was left out."],
      ["Note.md", expect.stringContaining("script parts were left out")],
      ["Long.md", expect.stringContaining("too long")],
    ]);
  });

  it("refuses more notes than one import can hold", async () => {
    await expect(
      read({ "1.md": "", "2.md": "", "3.md": "" }, 2),
    ).rejects.toThrow("can hold 2 records");
  });
});

describe("a vault with one folder at its top", () => {
  it.each([
    ["My world", "ARTICLE", ""],
    ["Characters", "CHARACTER", "Characters"],
  ])("named %s has %s notes", async (folder, kind, group) => {
    const { records } = await read({
      [`${folder}/A.md`]: "a",
      [`${folder}/B.md`]: "b",
    });
    expect(records.map((r) => [r.kind, r.group])).toEqual([
      [kind, group],
      [kind, group],
    ]);
  });
});
