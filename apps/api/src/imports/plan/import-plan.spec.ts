import { describe, expect, it } from "vitest";
import { workTime } from "../../test/work-time";
import type { ImportChoices, ImportSource } from "@loreum/types";
import {
  linkTo,
  pictureMark,
  proposedRecord,
  type Proposal,
  type ProposedRecord,
} from "../proposal";
import type { SavedRecord } from "./decide";
import { ImportPlan, type EntityContents } from "./import-plan";
import { EMPTY_WORLD, type WorldSnapshot } from "./world-snapshot";

type Given = Partial<ProposedRecord> & { name: string };

const proposal = (
  records: Given[],
  source: ImportSource = "MARKDOWN",
): Proposal => ({
  source,
  records: records.map((record, index) =>
    proposedRecord({
      key: `r${index + 1}`,
      kind: "CHARACTER",
      group: "People",
      place: { file: `${record.name}.md` },
      ...record,
    }),
  ),
  warnings: [],
  moreWarnings: 0,
  tables: [],
  pictures: [
    { file: "a.png", byteSize: 100 },
    { file: "b.png", byteSize: 0 },
    { file: "c.png", byteSize: 40 },
  ],
});

const world = (more: Partial<WorldSnapshot>): WorldSnapshot => ({
  ...EMPTY_WORLD,
  ...more,
});
const withMara = world({
  records: [
    {
      id: "mara1",
      slug: "mara",
      name: "Mara",
      kind: "CHARACTER",
      secret: false,
    },
  ],
});

const plan = (
  records: Given[],
  {
    choices = {},
    into = EMPTY_WORLD,
    source,
    saved,
  }: {
    choices?: ImportChoices;
    into?: WorldSnapshot;
    source?: ImportSource;
    saved?: Record<string, SavedRecord>;
  } = {},
) => new ImportPlan(proposal(records, source), choices, into, saved);

const review = (made: ImportPlan) => made.review(Infinity);
const outcome = (made: ImportPlan) =>
  review(made).records.map(({ name, clash, action }) => [name, clash, action]);
const entity = (made: ImportPlan, at = 0) =>
  made.contentsOf(made.records[at]!, (n) => `image${n}`) as EntityContents;

describe("names that clash", () => {
  it.each([
    ["MARKDOWN", "skip"],
    ["WORLD_ANVIL", "skip"],
    ["SPREADSHEET", "update"],
  ] as const)("from %s with the world: %s", (source, action) => {
    expect(
      outcome(plan([{ name: "MARA" }], { into: withMara, source })),
    ).toEqual([["MARA", "world", action]]);
  });

  it("only clash within a kind", () => {
    expect(
      outcome(plan([{ name: "Mara", kind: "LOCATION" }], { into: withMara })),
    ).toEqual([["Mara", null, "create"]]);
  });

  it("get the next free number when the author makes another", () => {
    const made = plan(
      [{ name: "Mara" }, { name: "Mara" }, { name: "Mara (3)" }],
      {
        into: withMara,
        choices: { records: { r1: { action: "another" } } },
      },
    );
    expect(outcome(made)).toEqual([
      ["Mara (2)", "world", "another"],
      ["Mara", "world", "skip"],
      ["Mara (3)", null, "create"],
    ]);
  });

  it("make another when a name repeats in the files", () => {
    expect(outcome(plan([{ name: "Tam" }, { name: "tam" }]))).toEqual([
      ["Tam", null, "create"],
      ["tam (2)", "files", "another"],
    ]);
  });

  it("go away when the author gives another name", () => {
    expect(
      outcome(
        plan([{ name: "Mara" }], {
          into: withMara,
          choices: { records: { r1: { name: "Mara Voss" } } },
        }),
      ),
    ).toEqual([["Mara Voss", null, "create"]]);
  });

  it("aren't found in what an earlier part of the import saved", () => {
    const made = plan([{ name: "Mara" }, { name: "Mara" }], {
      into: withMara,
      saved: {
        r1: {
          id: "mara1",
          slug: "mara",
          kind: "CHARACTER",
          action: "create",
          entry: "h1",
        },
      },
    });
    expect(review(made).records).toEqual([
      expect.objectContaining({ name: "Mara", saved: true, clash: null }),
      expect.objectContaining({
        name: "Mara (2)",
        saved: false,
        clash: "files",
      }),
    ]);
    expect(review(made).counts).toEqual([
      { kind: "CHARACTER", create: 1, update: 0 },
    ]);
  });
});

describe("a record that an earlier part saved", () => {
  const saved = {
    r1: {
      id: "mara2",
      slug: "mara-2",
      kind: "CHARACTER" as const,
      action: "create" as const,
      entry: "h1",
    },
  };

  it("is linked by the name that it has in the world", () => {
    const made = plan(
      [{ name: "Mara" }, { name: "Tam", text: `With ${linkTo("r1")}.` }],
      {
        into: world({
          records: [
            ...withMara.records,
            {
              id: "mara2",
              slug: "mara-2",
              name: "Mara (2)",
              kind: "CHARACTER",
              secret: false,
            },
          ],
        }),
        saved,
      },
    );
    expect(entity(made, 1).description).toBe("With [[Mara (2)]].");
  });
});

describe("the history that saving adds", () => {
  it("counts records, new tags, categories, types, and gallery pictures", () => {
    const made = plan(
      [
        { name: "Mara", tags: ["crew", "pilot"], pictures: [0, 2] },
        { name: "Tam", tags: ["Pilot"] },
        { name: "Tern", kind: "TYPE:Ship" },
        { name: "Law", kind: "ARTICLE", category: "Rules", pictures: [0] },
      ],
      { into: world({ tags: ["Crew"] }) },
    );
    expect(made.historyEntries()).toBe(4 + 1 + 1 + 1 + 2);
  });
});

describe("fields with the names of JavaScript's own properties", () => {
  it.each(["constructor", "__proto__", "toString"])(
    "such as %s become custom fields",
    (label) => {
      const made = plan([{ name: "Mara", fields: [{ label, value: "Bob" }] }]);
      const { builtIn, custom, extra } = entity(made);
      expect(builtIn).toEqual({});
      expect(JSON.stringify([custom, extra])).toContain("Bob");
    },
  );
});

describe("kinds", () => {
  it("follow the author's choice for a record, then for its group", () => {
    const made = plan([{ name: "Mara" }, { name: "Tern", group: "Ships" }], {
      choices: {
        groups: { People: { kind: "ARTICLE" }, Ships: { kind: "TYPE:ship" } },
        records: { r1: { kind: "LOCATION" } },
      },
      into: world({
        types: [{ id: "t", slug: "ships", name: "Ship", fields: [] }],
      }),
    });
    expect(made.records.map(({ kind }) => kind)).toEqual([
      "LOCATION",
      "TYPE:Ship",
    ]);
    expect(review(made).newTypes).toEqual([]);
  });

  it("keep a record's own choice when its folder is changed afterwards", () => {
    const people = [{ name: "Mara" }, { name: "The Tide Guild" }];
    const kindsWith = (choices: ImportChoices) =>
      plan(people, { choices }).records.map(({ kind }) => kind);
    const records = { r2: { kind: "ORGANIZATION" as const } };

    expect(kindsWith({ records })).toEqual(["CHARACTER", "ORGANIZATION"]);
    expect(
      kindsWith({ records, groups: { People: { kind: "LOCATION" } } }),
    ).toEqual(["LOCATION", "ORGANIZATION"]);
  });

  it("name the types that saving makes, spelled one way", () => {
    const made = plan([
      { name: "Oar", kind: "TYPE:Weapon" },
      { name: "Gaff", kind: "TYPE:weapon" },
    ]);
    expect(review(made).newTypes).toEqual(["Weapon"]);
    expect(review(made).counts).toEqual([
      { kind: "TYPE:Weapon", create: 2, update: 0 },
    ]);
  });
});

describe("fields", () => {
  const field = (label: string, value: string) => ({ label, value });

  it("fill built-in fields, the world's fields, and new ones", () => {
    const made = plan(
      [
        {
          name: "Mara",
          fields: [
            field("Species", "Human"),
            field("eye colour", "Grey"),
            field("Height", "172"),
            field("Wanted", "yes"),
          ],
        },
      ],
      {
        into: world({
          fields: {
            ...EMPTY_WORLD.fields,
            CHARACTER: [
              { key: "eye_colour", label: "Eye colour", type: "text" },
            ],
          },
        }),
      },
    );
    expect(entity(made)).toMatchObject({
      builtIn: { species: "Human" },
      custom: { eye_colour: "Grey", height: 172, wanted: true },
      extra: "",
    });
    expect(made.typeChanges).toEqual([
      {
        kind: "CHARACTER",
        slug: null,
        fields: [
          { key: "eye_colour", label: "Eye colour", type: "text" },
          { key: "height", label: "Height", type: "number" },
          { key: "wanted", label: "Wanted", type: "boolean" },
        ],
      },
    ]);
  });

  it.each(["Species", "Race"])(
    "keep the words of a %s column in the text when the world links species to records",
    (label) => {
      const made = plan([{ name: "Mara", fields: [field(label, "Human")] }], {
        into: world({
          fields: {
            ...EMPTY_WORLD.fields,
            CHARACTER: [
              { key: "species", label: "Species", type: "entity_ref" },
            ],
          },
        }),
      });
      expect(entity(made)).toMatchObject({
        builtIn: {},
        custom: {},
        extra: expect.stringContaining("Human"),
      });
      expect(made.typeChanges).toEqual([]);
    },
  );

  it("keep a value that doesn't fit its field in the text, and say so", () => {
    const made = plan(
      [
        {
          name: "Mara",
          text: "A pilot.",
          fields: [field("Rank", "Third mate")],
        },
      ],
      {
        into: world({
          fields: {
            ...EMPTY_WORLD.fields,
            CHARACTER: [
              { key: "rank", label: "Rank", type: "select", options: ["Mate"] },
            ],
          },
        }),
      },
    );
    expect(entity(made)).toMatchObject({
      description: "A pilot.",
      extra: "**Rank:** Third mate",
      custom: {},
    });
    expect(review(made).warnings).toEqual([
      {
        place: { file: "Mara.md" },
        message:
          '"Rank" won\'t fit in a field of Mara, so it goes in the text.',
      },
    ]);
  });

  it.each([
    ["Fire, Ash", ["Fire", "Ash"]],
    ["ash; Salt, sea, and sky", ["Ash", "Salt, sea, and sky"]],
    ["Salt, sea, and sky, Fire, Fire", ["Salt, sea, and sky", "Fire"]],
    // The longest option at the start would leave a word over.
    ["Salt, sea, foam", ["Salt", "sea, foam"]],
    ["Salt, sky", undefined],
    ["Fire, ", undefined],
  ])("choose from options that can hold commas: %s", (text, chosen) => {
    const made = plan([{ name: "Mara", fields: [field("Magic", text)] }], {
      into: world({
        fields: {
          ...EMPTY_WORLD.fields,
          CHARACTER: [
            {
              key: "magic",
              label: "Magic",
              type: "multi_select",
              options: [
                "Fire",
                "Ash",
                "Salt",
                "Salt, sea",
                "sea, foam",
                "Salt, sea, and sky",
              ],
            },
          ],
        },
      }),
    });
    expect(entity(made).custom).toEqual(chosen ? { magic: chosen } : {});
  });

  it("don't read a number out of text that isn't one", () => {
    const made = plan([
      { name: "Mara", fields: [field("Code", "007")] },
      { name: "Tam", fields: [field("Code", "8")] },
    ]);
    expect(entity(made).custom).toEqual({ code: "007" });
  });

  it("stand beside an article, up to what fits there", () => {
    const made = plan([
      {
        name: "Sea law",
        kind: "ARTICLE",
        text: "Old.",
        fields: [
          field("Founded", linkTo("r2")),
          field("Oath", "x".repeat(501)),
        ],
      },
      { name: "Saltmere", kind: "LOCATION" },
    ]);
    expect(made.contentsOf(made.records[0]!, () => null)).toMatchObject({
      content: "Old.",
      extra: `**Oath:** ${"x".repeat(501)}`,
      infobox: [{ label: "Founded", value: "[[Saltmere]]" }],
    });
  });
});

describe("links", () => {
  it("name records as they are saved, with their type when a name is shared", () => {
    const made = plan(
      [
        {
          name: "Mara",
          text: `${linkTo("r2", "the port")} ${linkTo("r3")} ${linkTo("r4")} ${linkTo("r5", "her")} [[Somewhere]]`,
        },
        { name: "Saltmere", kind: "LOCATION" },
        { name: "Tern", kind: "TYPE:Ship" },
        { name: "Tern", kind: "ARTICLE" },
        { name: "Tam" },
      ],
      { choices: { records: { r5: { action: "skip" } } } },
    );
    expect(entity(made).description).toBe(
      "[[Saltmere|the port]] [[Ship:Tern|Tern]] [[Lore:Tern|Tern]] her [[Somewhere]]",
    );
  });

  it("point at the world's record when the imported one is skipped", () => {
    const made = plan([{ name: "Tam", text: linkTo("r2") }, { name: "Mara" }], {
      into: withMara,
    });
    expect(entity(made).description).toBe("[[Mara]]");
  });
});

describe("pictures", () => {
  const record = {
    name: "Mara",
    text: `Before\n\n${pictureMark(0, "On deck")}\n\nAfter`,
    sections: [{ id: "s".repeat(24), body: pictureMark(2, "Asleep") }],
  };

  it("go to an entity's gallery, and stay inside its secret sections", () => {
    const contents = entity(plan([record]));
    expect(contents).toMatchObject({
      description: "Before\n\nAfter",
      gallery: [{ picture: 0, caption: "On deck" }],
      sections: [
        {
          id: "s".repeat(24),
          field: "description",
          body: "![Asleep](image:image2)",
        },
      ],
    });
  });

  it("stay in an article's text", () => {
    const made = plan([{ ...record, kind: "ARTICLE" }]);
    expect(made.contentsOf(made.records[0]!, () => "i1")).toMatchObject({
      content: "Before\n\n![On deck](image:i1)\n\nAfter",
    });
  });

  it("count for the review when a record that is saved shows them", () => {
    const made = plan([record, { name: "Tam", pictures: [1] }]);
    expect(made.review(100).pictures).toEqual({
      count: 2,
      bytes: 140,
      fit: false,
    });
    expect(
      review(plan([record], { choices: { pictures: false } })).pictures.count,
    ).toBe(0);
  });
});

describe("secrets", () => {
  it("follow the source until the author chooses", () => {
    const made = plan([{ name: "Mara", secret: true }, { name: "Tam" }], {
      choices: { records: { r2: { secret: true } } },
    });
    expect(review(made).records.map(({ secret }) => secret)).toEqual([
      true,
      true,
    ]);
  });

  it("cover every record when the author imports everything hidden", () => {
    const made = plan([{ name: "Mara" }, { name: "Tam" }], {
      choices: { allSecret: true, records: { r1: { secret: false } } },
    });
    expect(review(made)).toMatchObject({
      open: 0,
      records: [{ secret: true }, { secret: true }],
    });
  });

  it("are left out of the records that readers of the world will see", () => {
    const hidden = { id: "m", slug: "mara", name: "Mara" };
    const made = plan(
      [
        { name: "Mara" },
        { name: "Tam" },
        { name: "Ana", secret: true },
        { name: "Bo" },
        { name: "Cy" },
      ],
      {
        into: world({
          records: [{ ...hidden, kind: "CHARACTER", secret: true }],
        }),
        choices: {
          records: { r1: { action: "update" }, r5: { action: "skip" } },
        },
      },
    );
    // Tam and Bo: an update never opens Mara.
    expect(review(made).open).toBe(2);
  });

  it("are counted for the review, whichever field they go to", () => {
    const sections = [{ id: "a".repeat(24), body: "A spy." }];
    const made = plan([
      { name: "Mara", secrets: "Lies.", sections },
      { name: "Sea law", kind: "ARTICLE", secrets: "Forged." },
      { name: "Tam" },
    ]);
    expect(review(made).records.map(({ secretTexts }) => secretTexts)).toEqual([
      2, 1, 0,
    ]);
  });

  it("of an article become a secret section of it", () => {
    const made = plan([
      { name: "Sea law", kind: "ARTICLE", text: "Old.", secrets: "Forged." },
    ]);
    const contents = made.contentsOf(made.records[0]!, () => null);
    expect(contents.sections.map(({ body }) => body)).toEqual(["Forged."]);
    expect(contents).toMatchObject({
      content: "Old.",
      extra: `<!-- loreum:section ${contents.sections[0]!.id} -->`,
    });
    expect(made.preview("r1")).toMatchObject({
      text: "Old.",
      secrets: ["Forged."],
    });
  });
});

it("keeps notes, and the pictures in them, from readers", () => {
  const notes = `The keeper lies. ${pictureMark(0, "The map")}`;
  const made = plan([
    { name: "Mira", text: "A cook.", notes },
    { name: "Sea law", kind: "ARTICLE", text: "Old.", notes },
  ]);
  expect(entity(made)).toMatchObject({
    description: "A cook.",
    notes: "The keeper lies. ![The map](image:image0)",
    gallery: [],
  });
  const article = made.contentsOf(made.records[1]!, (n) => `image${n}`);
  expect(article).toMatchObject({
    content: "Old.",
    extra: `<!-- loreum:section ${article.sections[0]!.id} -->`,
    sections: [
      {
        field: "content",
        body: "## Notes\n\nThe keeper lies. ![The map](image:image0)",
      },
    ],
  });
});

it("leaves out a record with more text than one can hold, and says so", () => {
  const made = plan([
    {
      name: "Annals",
      kind: "ARTICLE",
      text: "x".repeat(90_000),
      backstory: "y".repeat(20_000),
    },
  ]);
  expect(outcome(made)).toEqual([["Annals", null, "skip"]]);
  expect(review(made).warnings[0]!.message).toContain("more text than one");
});

it("puts an article under its parent, and breaks a circle", () => {
  const article = { kind: "ARTICLE" as const, text: "x" };
  const made = plan([
    { ...article, name: "A", parent: "r2" },
    { ...article, name: "B", parent: null },
    { ...article, name: "C", parent: "r4" },
    { ...article, name: "D", parent: "r3" },
  ]);
  expect(
    made.records.map((r) => {
      const contents = made.contentsOf(r, () => null);
      return contents.type === "article" ? contents.parent : undefined;
    }),
  ).toEqual(["r2", null, null, null]);
});

it("plans thousands of records in little time", () => {
  const records = Array.from({ length: 5_000 }, (_, n) => ({
    name: `Person ${n % 100}`,
    text: `${linkTo(`r${n || 1}`)} `.repeat(20),
    fields: [{ label: `Field ${n % 40}`, value: "x" }],
  }));
  const before = workTime();
  review(plan(records));
  expect(workTime() - before).toBeLessThan(2_000);
});

it("writes tags as the world does, or as the files did first", () => {
  const made = plan(
    [
      { name: "Mara", tags: ["crew", "Pilot", "CREW"] },
      { name: "Tam", tags: ["pilot"] },
    ],
    { into: world({ tags: ["Crew"] }) },
  );
  expect(entity(made).tags).toEqual(["Crew", "Pilot"]);
  expect(entity(made, 1).tags).toEqual(["Pilot"]);
});

it("shows the fields of a record that is left out once", () => {
  const made = plan(
    [
      {
        name: "Mara",
        text: "A pilot.",
        fields: [{ label: "Ship", value: "The Cormorant" }],
      },
    ],
    { into: withMara },
  );
  expect(made.preview("r1")).toMatchObject({
    text: "A pilot.",
    fields: [{ label: "Ship", value: "The Cormorant" }],
  });
});
