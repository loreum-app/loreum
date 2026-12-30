import { describe, expect, it } from "vitest";
import { workTime } from "../../test/work-time";
import { strToU8, zipSync } from "fflate";
import { linkTo } from "../proposal";
import { openTree } from "./file-tree";
import { readWorldAnvil } from "./world-anvil";

const read = async (
  files: Record<string, unknown>,
  { maxRecords = 100 }: { maxRecords?: number } = {},
) => {
  const kept = new Map<number, Uint8Array>();
  const zip = zipSync(
    Object.fromEntries(
      Object.entries(files).map(([path, value]) => [
        path,
        value instanceof Uint8Array
          ? value
          : strToU8(typeof value === "string" ? value : JSON.stringify(value)),
      ]),
    ),
  );
  const proposal = await readWorldAnvil(
    await openTree([{ name: "world.zip", bytes: zip }]),
    {
      maxRecords,
      keepPicture: (number, bytes) => {
        kept.set(number, bytes);
        return Promise.resolve();
      },
    },
  );
  return { ...proposal, kept };
};

const person = (more: object = {}) => ({
  id: "p-1",
  title: "Mara Quill",
  entityClass: "Person",
  state: "public",
  content: "",
  ...more,
});

describe("readWorldAnvil", () => {
  it("reads an article with its text, fields, tags, and links", async () => {
    const { records, warnings } = await read({
      "articles/mara.json": person({
        slug: "mara-quill",
        isDraft: false,
        content: "[p]A pilot from @[Saltmere](settlement:s-1).[/p]",
        tags: "pilot, crew",
        excerpt: "A pilot.",
        species: { id: "x-9", title: "Human" },
        eyes: "Grey",
        history: "She left [b]home[/b].",
        currentLocation: { id: "s-1", title: "Saltmere" },
        category: { id: "c", title: "Crew" },
      }),
      "articles/saltmere.json": {
        id: "s-1",
        title: "Saltmere",
        entityClass: "Settlement",
        state: "public",
        population: 1200,
      },
    });
    expect(warnings).toEqual([]);
    expect(records).toEqual([
      expect.objectContaining({
        key: "w1",
        kind: "CHARACTER",
        name: "Mara Quill",
        group: "Person",
        secret: false,
        summary: "A pilot.",
        text: `A pilot from ${linkTo("w2", "Saltmere")}.`,
        backstory: "She left **home**.",
        tags: ["pilot", "crew"],
        category: "Crew",
        fields: [
          { label: "Species", value: "Human" },
          { label: "Eyes", value: "Grey" },
          { label: "Current location", value: linkTo("w2", "Saltmere") },
        ],
      }),
      expect.objectContaining({
        key: "w2",
        kind: "LOCATION",
        name: "Saltmere",
        fields: [{ label: "Population", value: "1200" }],
      }),
    ]);
  });

  it.each([
    ["a private article", { state: "private" }, true],
    ["a draft", { isDraft: true }, true],
    ["an article for subscribers", { subscribergroups: [{ id: "g" }] }, true],
    ["an article without a state", { state: undefined }, true],
    ["work in progress", { isWip: true }, true],
    ["a public article", {}, false],
  ])("with %s, sets secret to match", async (_what, more, secret) => {
    const { records } = await read({ "a.json": person(more) });
    expect(records[0]!.secret).toBe(secret);
  });

  it("keeps secrets, spoilers, and author's notes out of the open text", async () => {
    const { records, warnings } = await read({
      "a.json": person({
        content: "Open. [secret:z-1] [spoiler]She lies.[/spoiler]",
        authornotes: "Kill her in act two.",
        gmNotes: "Has the key.",
        profession: "Pilot [spoiler]and spy[/spoiler]",
      }),
      "secrets/one.json": {
        id: "z-1",
        entityClass: "Secret",
        title: "Her father",
        content: "Is the king.",
      },
      "secrets/two.json": {
        id: "z-2",
        entityClass: "Secret",
        title: "Her debt",
        content: "Is large.",
        article: { id: "p-1" },
      },
    });
    const { text, sections, secrets, fields } = records[0]!;
    expect(sections.map(({ body }) => body)).toEqual([
      "**Her father**\n\nIs the king.",
      "She lies.",
      "and spy",
      "**Her debt**\n\nIs large.",
    ]);
    expect(text.replace(/<!-- loreum:section [a-z0-9]{24} -->/g, "#")).toBe(
      "Open.\n\n#\n\n#\n\n## Profession\n\nPilot\n\n#\n\n#",
    );
    expect(secrets).toBe(
      "Kill her in act two.\n\n**Gm notes**\n\nHas the key.",
    );
    expect(fields).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("keeps a spoiler in an excerpt or a tag for spoilers out of the open", async () => {
    const { records } = await read({
      "a.json": person({
        content: "Open.",
        excerpt: "A pilot. [spoiler]And a spy.[/spoiler]",
      }),
      "b.json": person({ id: "p-2", title: "Tam", tags: "spoiler" }),
    });
    expect(records[0]).toMatchObject({ summary: "A pilot.", secret: false });
    expect(records[0]!.text).not.toContain("spy");
    expect(records[0]!.sections.map(({ body }) => body)).toEqual([
      "And a spy.",
    ]);
    expect(records[1]!.secret).toBe(true);
  });

  it.each(["constructor", "__proto__"])(
    "reads a property and a kind named %s like any other",
    async (name) => {
      const { records, warnings } = await read({
        "a.json": `{"id":"p-1","title":"Mara","entityClass":"Person","state":"public","${name}":"Bob"}`,
        "b.json": person({ id: "p-2", title: "Tam", entityClass: name }),
      });
      const mara = records.find((record) => record.name === "Mara")!;
      expect(JSON.stringify([mara.fields, mara.text])).toContain("Bob");
      // A template that Loreum doesn't know is left out, and the author is told.
      expect(records).toHaveLength(1);
      expect(warnings.map(({ place }) => place)).toEqual([{ file: name }]);
    },
  );

  it("names a secret that belongs to no article", async () => {
    const { warnings } = await read({
      "a.json": person(),
      "b.json": { id: "z", entityClass: "Secret", title: "Lost", content: "x" },
    });
    expect(warnings).toEqual([
      {
        place: { file: "Lost" },
        message:
          "This secret belongs to no article in the files, so it was left out.",
      },
    ]);
  });

  it("uses pictures that are in the files, and never fetches the others", async () => {
    const { records, pictures, kept, warnings } = await read({
      "a.json": person({
        portrait: { id: "i-1" },
        content: "[img:i-2]",
      }),
      "images/1.json": {
        id: "i-1",
        entityClass: "Image",
        title: "Mara",
        filename: "mara.png",
      },
      "images/2.json": {
        id: "i-2",
        entityClass: "Image",
        title: "The dock",
        url: "https://pictures.example/dock.png",
      },
      "images/mara.png": strToU8("picture"),
    });
    expect(records[0]!.pictures).toEqual([0]);
    expect(records[0]!.text).toBe(
      "[The dock](https://pictures.example/dock.png)",
    );
    expect(pictures).toEqual([{ file: "images/mara.png", byteSize: 7 }]);
    expect([...kept.keys()]).toEqual([0]);
    expect(warnings).toEqual([
      {
        place: { file: "Pictures" },
        message:
          "1 picture is named in the files, and World Anvil's export doesn't hold it. Download them from World Anvil and add them to the galleries.",
      },
    ]);
  });

  it("puts an article under its parent, with its template as its group", async () => {
    const { records } = await read({
      "a.json": {
        id: "l-1",
        title: "Sea law",
        templateType: "law",
        state: "public",
        articleParent: { id: "l-2" },
      },
      "b.json": {
        id: "l-2",
        title: "Laws",
        templateType: "article",
        state: "public",
      },
    });
    expect(
      records.map(({ kind, group, parent }) => [kind, group, parent]),
    ).toEqual([
      ["ARTICLE", "Law", "w2"],
      ["ARTICLE", "Article", null],
    ]);
  });

  it("names the files that it can't read and the kinds that it leaves out", async () => {
    const { records, warnings } = await read({
      "a.json": person(),
      "broken.json": "{",
      "map.json": { id: "m", entityClass: "Map", title: "Sea" },
    });
    expect(records).toHaveLength(1);
    expect(warnings).toEqual([
      {
        place: { file: "broken.json" },
        message: "This file can't be read, so it was left out.",
      },
      {
        place: { file: "Map" },
        message:
          "1 file of this kind was left out. Loreum reads articles, secrets, and pictures from World Anvil.",
      },
    ]);
  });

  it("refuses an export without articles, and one with too many", async () => {
    await expect(read({ "a.json": { some: "thing" } })).rejects.toThrow(
      "no articles that Loreum knows",
    );
    await expect(
      read({ "a.json": [person(), person()] }, { maxRecords: 1 }),
    ).rejects.toThrow("One import can hold 1 records");
  });

  it("reads a history with a long run of empty lines in little time", async () => {
    const before = workTime();
    const { records } = await read({
      "a.json": person({ history: `One.${"\n".repeat(400_000)}Two.` }),
    });
    expect(workTime() - before).toBeLessThan(5_000);
    expect(records[0]!.backstory).toBe("One.\n\nTwo.");
  });
});
