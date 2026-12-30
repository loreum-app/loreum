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
      expect.stringContaining("imported as a link"),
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
    ["---\ndraft: true\n---\nx", "Notes", true],
    ["---\nstatus: draft\n---\nx", "Notes", true],
    ["---\nstatus: missing\n---\nx", "Notes", false],
    ["---\nvisibility: private\n---\nx", "Notes", true],
    ["---\nvisibility: public\n---\nx", "Notes", false],
    ["---\ntags: [spoiler]\n---\nx", "Notes", true],
    ["x #status/draft", "Notes", true],
    ["x", "Spoilers", true],
    ["---\nhidden_from_players: true\n---\nx", "Notes", true],
    ["---\nveröffentlicht: nein\n---\nx", "Notes", true],
    ["x", "Brouillons", true],
    ["x", "Notes", false],
  ])("reads %j in %s as secret: %s", async (text, folder, secret) => {
    const { records } = await read({ [`${folder}/One.md`]: text, "Z.md": "" });
    expect(records[0]!.secret).toBe(secret);
  });

  it.each([
    ["a spoiler callout", "> [!spoiler] Twist\n> Mira did it."],
    [
      "a callout in a callout",
      "> [!note] Day\n> > [!spoiler]\n> > Mira did it.",
    ],
    ["a Spoilers heading", "## Spoilers\nMira did it."],
    ["an underlined Spoilers heading", "Spoilers\n---\nMira did it."],
    ["a bold line as a heading", "**GM only**\n\nMira did it."],
    ["a Keeper heading", "## Keeper\nMira did it."],
    ["an OOC heading", "## OOC\nMira did it."],
    ["a heading in another language", "## Notas del máster\nMira did it."],
    ["a chat spoiler", "||Mira did it.||"],
    ["a hidden element", "<div hidden>\n\nMira did it.\n\n</div>"],
    ["a fenced spoiler", ":::spoiler The end\nMira did it.\n:::"],
    [
      "a fenced spoiler with a box in it",
      "::: {.spoiler}\n:::note\nx\n:::\nMira did it.\n:::",
    ],
    ["a fenced spoiler that never ends", ":::spoiler\nMira did it."],
    [
      "a folded spoiler",
      "<details><summary>Spoiler</summary>Mira did it.</details>",
    ],
  ])("hides what %s holds", async (_what, words) => {
    const { records } = await read({ "Dock.md": `Open.\n\n${words}` });
    const { text, sections, secret } = records[0]!;
    expect(secret).toBe(false);
    expect(text).toContain("Open.");
    expect(text).not.toContain("Mira");
    expect(sections.map(({ body }) => body).join()).toContain("Mira did it.");
  });

  it("keeps a fenced box that isn't secret, and what follows a secret one", async () => {
    const { records } = await read({
      "Dock.md": ":::note\nWet.\n:::\n\n:::spoiler\nMira.\n:::\n\nOpen.",
    });
    expect(shown(records[0]!)).toBe(":::note\nWet.\n:::\n\n{Mira.}\n\nOpen.");
  });

  it("reads a mark in the name of a file, and not a secret in the middle of one", async () => {
    const { records, warnings } = await read({
      "The hatch (draft).md": "x",
      "GM - Plans.md": "x",
      "MJ - Plans.md": "x",
      "The Secret Door.md": "x",
    });
    expect(
      Object.fromEntries(records.map(({ name, secret }) => [name, secret])),
    ).toEqual({
      "The hatch (draft)": true,
      "GM - Plans": true,
      "MJ - Plans": true,
      "The Secret Door": false,
    });
    expect(warnings.map(({ message }) => message)).toEqual([
      expect.stringContaining('The name "MJ - Plans"'),
    ]);
  });

  it("hides what is named by one hiding word, and lists it", async () => {
    const { records, warnings } = await read({
      "Referee.md": "x",
      "Entwurf/Dock.md": "x",
      "Tam.md": "---\ntags: [draft, crew]\n---\nx",
      "Ana.md": "Open.\n\n## Secrets\n\nA spy.\n\n> [!spoiler]\n> She lies.",
      "Caches.md": "x",
    });
    expect(
      records.map(({ name, secret, tags, category }) => ({
        name,
        secret,
        tags,
        category,
      })),
    ).toEqual([
      { name: "Referee", secret: true, tags: [], category: null },
      { name: "Dock", secret: true, tags: [], category: null },
      { name: "Tam", secret: true, tags: ["crew"], category: null },
      { name: "Ana", secret: false, tags: [], category: null },
      { name: "Caches", secret: false, tags: [], category: null },
    ]);
    expect(warnings.map(({ message }) => message)).toEqual([
      'The name "Referee" may mean a secret, so Loreum hid this record. If it isn\'t secret, untick Hidden for it under Records.',
      'The folder "Entwurf" may mean a secret, so Loreum hid this record. If it isn\'t secret, untick Hidden for it under Records.',
      'The tag "draft" may mean a secret, so Loreum hid this record. If it isn\'t secret, untick Hidden for it under Records.',
      'The heading "Secrets" may mean a secret, so Loreum made its text a secret section in this record. If the text isn\'t secret, share it after the import.',
    ]);
  });

  it("names a note that is too long because of a quotation with hundreds of thousands of lines", async () => {
    const { warnings } = await read({
      "Dock.md": `> [!note]\n${">\n".repeat(300_000)}> Wet.`,
    });
    expect(warnings.map(({ message }) => message)).toEqual([
      expect.stringContaining("Dock is too long to import"),
    ]);
  }, 30_000);

  it("hides a note whose HTML is nested too deep, and says so", async () => {
    const { records, warnings } = await read({
      "Dock.md": `${"<div>".repeat(100)}<spoiler>Mira did it.`,
    });
    expect(records[0]!.text).not.toContain("Mira");
    expect(records[0]!.sections[0]!.body).toContain("Mira did it.");
    expect(warnings[0]!.message).toBe(
      "Loreum couldn't read the HTML in this record, so it hid the text in case it holds a secret.",
    );
  });

  it("reads lists of hundreds of thousands of tags and names", async () => {
    const list = Array.from({ length: 200_000 }, (_, n) => `t${n}`).join(", ");
    const { records } = await read({
      "Mara.md": `---\ntags: [${list}]\n---\nx`,
      "Tam.md": `---\naliases: [${list}]\n---\nx`,
    });
    expect(records[0]!.tags.slice(0, 2)).toEqual(["t0", "t1"]);
    expect(records[1]!.otherNames.slice(0, 2)).toEqual(["t0", "t1"]);
  }, 60_000);

  it("makes no category of a folder whose name is only a mark, because everyone sees categories", async () => {
    const { records } = await read({
      "GM/Plot.md": "x",
      "GM only/Twist.md": "x",
      "GM/Factions/Gulls.md": "x",
      "Secret societies/Order.md": "x",
    });
    expect(
      records.map(({ name, secret, category }) => [name, secret, category]),
    ).toEqual(
      expect.arrayContaining([
        ["Plot", true, null],
        ["Twist", true, null],
        ["Gulls", true, "Factions"],
        ["Order", true, "Secret societies"],
      ]),
    );
  });

  it("hides what may be meant to be hidden, and lists it for the author", async () => {
    const { records, warnings } = await read({
      "A.md": "---\nvisibility: friends\n---\nx",
      "B.md": "Open.\n\n## The secret door\nBehind the tapestry.",
      "C.md": "Open.",
    });
    expect(records.map(({ secret }) => secret)).toEqual([true, false, false]);
    expect(records[1]!.text).not.toContain("tapestry");
    expect(warnings).toHaveLength(2);
    expect(warnings[0]!.message).toContain("visibility");
    expect(warnings[1]!.message).toContain("The secret door");
  });

  it("makes a link of a remote picture that is written as a reference", async () => {
    const { records } = await read({
      "A.md":
        "![Map][m] and [site][s]\n\n[m]: http://10.0.0.1/a.png\n[s]: https://example.com/a_(b)",
    });
    expect(records[0]!.text).toBe(
      "[Map](http://10.0.0.1/a.png) and [site](https://example.com/a_%28b%29)",
    );
  });

  it("limits summaries, tags, other names, and field names, and keeps the words", async () => {
    const long = "word ".repeat(400).trim();
    const list = (count: number) =>
      `[${Array.from({ length: count }, (_, n) => `t${n}`).join(", ")}]`;
    const { records } = await read({
      "A.md": `---\nsummary: ${long}\ntags: ${list(80)}\naliases: ${list(80)}\n${"k".repeat(300)}: value\n---\nText.`,
    });
    const { summary, text, tags, otherNames, fields } = records[0]!;
    expect(summary).toBe("");
    expect(text).toContain(long);
    expect(text).toContain("k".repeat(300));
    expect(tags).toHaveLength(50);
    expect(otherNames).toHaveLength(40);
    expect(fields).toEqual([]);
  });

  it("takes in no more pictures than an import can hold", async () => {
    const names = Array.from({ length: 2_010 }, (_, n) => `p${n}.png`);
    const { kept, warnings } = await read({
      ...Object.fromEntries(names.map((name) => [name, PNG])),
      "A.md": names.map((name) => `![[${name}]]`).join("\n"),
    });
    expect(kept).toHaveLength(2_000);
    expect(warnings).toEqual([
      expect.objectContaining({ message: expect.stringContaining("2,000") }),
    ]);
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
        message: expect.stringContaining("couldn't read the properties"),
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
      ["Note.md", expect.stringContaining("left out: script")],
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

  it.each([
    ["spaces after a link's address", `[a]: b${" ".repeat(400_000)}c`],
    ["brackets after a box's name", `::: a ${"]".repeat(400_000)}b`],
    ["front matter with errors", `---\n[[${"[b]".repeat(40_000)}\n---\n`],
  ])(
    "reads a note with a long run of %s in little time",
    async (_what, note) => {
      const started = performance.now();
      await read({ "Mara.md": note });
      expect(performance.now() - started).toBeLessThan(10_000);
    },
  );

  it("keeps front matter with an endless indent as text, and hides the record", async () => {
    const started = performance.now();
    const { records, warnings } = await read({
      "Mara.md": `---\nage: 34\n${" ".repeat(50_000)}more\n---\nA pilot.`,
    });
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(records[0]).toMatchObject({ secret: true, fields: [] });
    expect(records[0]!.text).toMatch(
      /^```\nage: 34\n +more\n```\n\nA pilot\.$/,
    );
    expect(warnings[0]!.message).toContain("couldn't read the properties");
  });

  it("doesn't repeat a very long indent before every line of a quotation", async () => {
    const { records } = await read({
      "Mara.md": `${" ".repeat(20_000)}> [!note] Weather\n${"> Rain.\n".repeat(200)}`,
    });
    expect(records[0]!.text.length).toBeLessThan(200 * 120);
    expect(records[0]!.text.match(/Rain\./g)).toHaveLength(200);
  });

  it("finds the notes and pictures of many links when very many files share a name", async () => {
    const folders = Array.from({ length: 1_500 }, (_, n) => `f${n}`);
    const started = performance.now();
    const { records } = await read(
      {
        "index.md": "",
        ...Object.fromEntries(
          folders.flatMap((folder) => [
            [
              `${folder}/index.md`,
              `[[index]] ![[dock.png]] ${"[[f7/index]] ![[f7/dock.png]] ".repeat(100)}`,
            ],
            [`${folder}/dock.png`, PNG],
          ]),
        ),
      },
      2_000,
    );
    expect(performance.now() - started).toBeLessThan(10_000);
    const [own, seventh] = [1, 8].map((at) => records[at]!);
    expect(own!.text.startsWith(`${linkTo(own!.key)} `)).toBe(true);
    expect(own!.text).toContain(linkTo(seventh!.key));
  });
});
