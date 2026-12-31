import { strFromU8, unzipSync } from "fflate";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { FieldDefinition, ImportState, WorldImport } from "@loreum/types";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import { writeWorkbook } from "../script-sheets/xlsx";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { worldMembersFixture, type Session } from "../test/world-members";
import { readWorkbook } from "./files/xlsx";
import { importTemplate } from "./import-template";
import { WORLD_READ_ONLY_MESSAGE } from "../billing/entitlements.service";
import { EMPTY_WORLD, type WorldTypes } from "./plan/world-snapshot";
import { readSpreadsheets } from "./readers/spreadsheet";

type Row = Record<string, string>;

const FILE = "loreum-import.xlsx";

/** The words in the first row of each sheet, by the sheet's name. */
async function headingsOf(file: Uint8Array): Promise<Record<string, string[]>> {
  const sheets = await readWorkbook(file, FILE, 1_000);
  return Object.fromEntries(
    sheets.map(({ name, rows }) => [
      name ?? "",
      [...rows[0]!.cells.values()].map((cell) =>
        "text" in cell ? cell.text : "",
      ),
    ]),
  );
}

/** What the instructions say, a row for each heading. */
async function guideOf(file: Uint8Array): Promise<string[][]> {
  const [guide] = await readWorkbook(file, FILE, 1_000);
  return guide!.rows.map(({ cells }) =>
    [0, 1, 2].map((index) => {
      const cell = cells.get(index);
      return cell && "text" in cell ? cell.text : "";
    }),
  );
}

/** The blank spreadsheet with rows written under its headings. */
async function filled(file: Uint8Array, rows: Record<string, Row[]>) {
  const headings = await headingsOf(file);
  const written = Object.entries(rows).flatMap(([sheet, records]) =>
    records.flatMap((record) =>
      Object.keys(record).map((heading) => [sheet, heading] as const),
    ),
  );
  for (const [sheet, heading] of written) {
    expect(headings[sheet]).toContain(heading);
  }
  const [guideName] = Object.keys(headings);
  const [, ...guide] = await guideOf(file);
  return writeWorkbook(
    Object.entries(headings).map(([name, titles]) => ({
      name,
      columns: titles.map((title) => ({ title, width: 20 })),
      rows:
        name === guideName
          ? guide
          : (rows[name] ?? []).map((record) =>
              titles.map((title) => record[title] ?? ""),
            ),
    })),
  );
}

const field = (
  key: string,
  label: string,
  type: FieldDefinition["type"] = "text",
  more: Partial<FieldDefinition> = {},
): FieldDefinition => ({ key, label, type, ...more });

const worldWith = (types: Record<string, FieldDefinition[]>): WorldTypes => ({
  ...EMPTY_WORLD,
  types: Object.entries(types).map(([name, fields]) => ({
    id: name,
    slug: name.toLowerCase(),
    name,
    fields,
  })),
});

const readTemplate = async (world: WorldTypes, rows: Record<string, Row[]>) =>
  readSpreadsheets(
    [
      {
        name: FILE,
        bytes: await filled(await importTemplate(world), rows),
      },
    ],
    {},
    { maxRecords: 100, typeNames: world.types.map(({ name }) => name) },
  );

describe("The blank spreadsheet", () => {
  it("has a sheet for each built-in type, after the instructions", async () => {
    const hidden = ["Notes", "Secret notes", "Secret"];
    const shared = [
      "Name",
      "Other names",
      "Summary",
      "Description",
      "Backstory",
      "Tags",
      ...hidden,
    ];
    expect(await headingsOf(await importTemplate(EMPTY_WORLD))).toEqual({
      Instructions: ["Loreum import instructions", "Heading", "What to write"],
      Characters: [...shared, "Age", "Gender", "Species", "Role"],
      Locations: [...shared, "Region", "Condition"],
      Organizations: [...shared, "Ideology", "Territory"],
      Lore: ["Name", "Category", "Description", "Tags", ...hidden],
    });
  });

  it("matches every column to what its heading says", async () => {
    const { tables } = await readTemplate(EMPTY_WORLD, {
      Characters: [{ Name: "Mara" }],
      Lore: [{ Name: "Sea law" }],
    });
    expect(
      tables.map(({ kind, columns }) => [
        kind,
        Object.fromEntries(columns.map(({ heading, use }) => [heading, use])),
      ]),
    ).toEqual([
      [
        "CHARACTER",
        {
          Name: "name",
          "Other names": "otherNames",
          Summary: "summary",
          Description: "description",
          Backstory: "backstory",
          Tags: "tags",
          Notes: "notes",
          "Secret notes": "secrets",
          Secret: "secret",
          Age: "field",
          Gender: "field",
          Species: "field",
          Role: "field",
        },
      ],
      [
        "ARTICLE",
        {
          Name: "name",
          Category: "category",
          Description: "description",
          Tags: "tags",
          Notes: "notes",
          "Secret notes": "secrets",
          Secret: "secret",
        },
      ],
    ]);
  });

  it("makes no records while nothing is filled in", async () => {
    await expect(readTemplate(EMPTY_WORLD, {})).rejects.toThrow(
      "These spreadsheets have no rows under their headings.",
    );
  });

  it("leaves out its instructions under any name, and reads a person's own sheet with their name", async () => {
    const file = await writeWorkbook([
      {
        name: "Instructions",
        columns: [
          { title: "Name", width: 20 },
          { title: "Text", width: 20 },
        ],
        rows: [["The ferry", "Pull the rope."]],
      },
      {
        name: "Renamed",
        columns: [{ title: "Loreum import instructions", width: 20 }],
        rows: [["Give each record its own row."]],
      },
    ]);
    const { records } = await readSpreadsheets(
      [{ name: "own.xlsx", bytes: file }],
      {},
      { maxRecords: 10 },
    );
    expect(records.map(({ name, text }) => [name, text])).toEqual([
      ["The ferry", "Pull the rope."],
    ]);
  });

  it("gives each of the world's types a sheet that is read as that type, whatever its name", async () => {
    const types = [
      "City",
      "Enemies",
      "Characters",
      "History",
      "Songs / Poems?",
      "A very long name for a type of record",
      "A very long name for a type of recipe",
    ];
    const world = worldWith(
      Object.fromEntries(types.map((name) => [name, []])),
    );
    const sheets = Object.keys(
      await headingsOf(await importTemplate(world)),
    ).slice(5);
    expect(sheets).toEqual([
      "City",
      "Enemies",
      "Characters (2)",
      "History (2)",
      "Songs Poems",
      "A very long name for a type of",
      "A very long name for a type (2)",
    ]);

    const { records } = await readTemplate(
      world,
      Object.fromEntries(
        sheets.map((sheet) => [sheet, [{ Name: `In ${sheet}` }]]),
      ),
    );
    expect(records.map(({ kind }) => kind)).toEqual(
      types.map((name) => `TYPE:${name}`),
    );
  });

  it("marks the headings of fields whose labels mean something else, and reads their labels", async () => {
    const labels = ["Crew", "History", "Title", "Status", "Secret", "Tags"];
    const world = worldWith({
      Ship: labels.map((label) => field(label.toLowerCase(), label)),
    });
    const { records, warnings } = await readTemplate(world, {
      Ship: [
        {
          Name: "Tern",
          Crew: "12",
          "History (field)": "Built in a storm",
          "Title (field)": "HMS",
          "Status (field)": "draft",
          "Secret (field)": "yes",
          "Tags (field)": "a, b",
        },
      ],
    });
    expect(warnings).toEqual([]);
    expect(records).toEqual([
      expect.objectContaining({
        name: "Tern",
        secret: false,
        backstory: "",
        tags: [],
        fields: [
          { label: "Crew", value: "12" },
          { label: "History", value: "Built in a storm" },
          { label: "Title", value: "HMS" },
          { label: "Status", value: "draft" },
          { label: "Secret", value: "yes" },
          { label: "Tags", value: "a, b" },
        ],
      }),
    ]);
  });

  it("names the fields it has no column for, and says what the others take", async () => {
    const file = await importTemplate(
      worldWith({
        Ship: [
          field("crew", "Crew", "number", {
            min: 1,
            unit: "sailors",
            description: "Without passengers",
          }),
          field("class", "Class", "select", { options: ["Sloop", "Brig"] }),
          field("captain", "Captain", "entity_ref"),
          field("wages", "Wages", "calculated", { formula: "crew * 2" }),
          field("sails", "Sails", "text", { kind: "Sailing ship" }),
        ],
      }),
    );
    const headings = await headingsOf(file);
    expect(headings["Ship"]!.slice(-3)).toEqual(["Secret", "Crew", "Class"]);

    const about = (await guideOf(file)).filter(([sheet]) => sheet === "Ship");
    expect(about).toEqual([
      [
        "Ship",
        "Crew",
        "Without passengers. A number, 1 or more. The unit is sailors. Leave it out of the cell.",
      ],
      ["Ship", "Class", "One of these: Sloop, Brig."],
      [
        "Ship",
        "",
        "Fill these in after the import, as a spreadsheet can't hold them: Captain, Sails.",
      ],
    ]);
  });

  it.each([
    [
      null,
      " In a tabletop game, a player can read this for their own character, so put what that player must not know under Notes.",
    ],
    [
      "TABLETOP",
      " A player can read this for their own character, so put what that player must not know under Notes.",
    ],
    ["STORY", ""],
    ["VIDEO_GAME", ""],
  ] as const)(
    "says who can read a character's secrets in a world of type %s",
    async (kind, more) => {
      const guide = await guideOf(
        await importTemplate({ ...EMPTY_WORLD, kind }),
      );
      const help =
        "What readers and players must not know yet. It stays hidden until you share it.";
      expect(guide.filter(([, heading]) => heading === "Secret notes")).toEqual(
        [
          ["Every sheet except Lore", "Secret notes", help + more],
          ["Lore", "Secret notes", help],
        ],
      );
    },
  );

  it("says to put semicolons between options that hold commas", async () => {
    const world = worldWith({
      Spell: [
        field("needs", "Needs", "multi_select", {
          options: ["Salt", "Oil, lamp", "Ash"],
        }),
      ],
    });
    const guide = await guideOf(await importTemplate(world));
    expect(guide.find(([, heading]) => heading === "Needs")![2]).toBe(
      "One or more of these, with semicolons between them: Salt; Oil, lamp; Ash.",
    );
  });

  it("hides no rows for the name of a type that sounds secret, only for other marks", async () => {
    const world = worldWith({ "Secret Societies": [], Spoilers: [] });
    const { records, warnings } = await readTemplate(world, {
      "Secret Societies": [
        { Name: "The Gulls" },
        { Name: "Ember Choir", Secret: "yes" },
        { Name: "The Oars", Tags: "secret" },
      ],
      Spoilers: [{ Name: "The flood" }],
    });
    expect(records.map(({ name, secret }) => [name, secret])).toEqual([
      ["The Gulls", false],
      ["Ember Choir", true],
      ["The Oars", true],
      ["The flood", false],
    ]);
    expect(warnings).toEqual([
      {
        message:
          'The tag "secret" may mean a secret, so this record is hidden. You can untick Hidden under Records.',
        place: { file: `${FILE} › Secret Societies`, row: 4 },
      },
    ]);
  });

  it("is never refused for its instructions, however many types and fields the world has", async () => {
    const fields = Array.from({ length: 100 }, (_, n) =>
      field(`f${n}`, `Field ${n}`),
    );
    const world = worldWith(
      Object.fromEntries(
        Array.from({ length: 100 }, (_, n) => [`Type ${n}`, fields]),
      ),
    );
    const sheets = await readWorkbook(await importTemplate(world), FILE, 0);
    expect(sheets).toHaveLength(100);
    expect(sheets[0]!.rows.length).toBeGreaterThan(8_500);
  }, 60_000);

  it("writes headings that look like formulas as text", async () => {
    const file = await importTemplate(
      worldWith({ Ship: [field("a", '=HYPERLINK("http://example.com")')] }),
    );
    const sheet = strFromU8(unzipSync(file)["xl/worksheets/sheet6.xml"]!);
    expect(sheet).toContain(
      't="inlineStr"><is><t xml:space="preserve">=HYPERLINK(&quot;http://example.com&quot;)</t>',
    );
    expect(sheet).not.toContain("<f");
  });
});

describe("The blank spreadsheet of a world (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let people: ReturnType<typeof worldMembersFixture>;
  let owner: Session;

  beforeAll(async () => {
    vi.stubEnv("COLLABORATION_ENABLED", "true");
    vi.stubEnv("SECRET_SECTIONS_ENABLED", "true");
    ({ app, prisma, module } = await createTestApp({
      imageStorage: new InMemoryImageStorage(),
    }));
    people = worldMembersFixture(app, prisma, module);
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await people.signIn("Odalys");
    await prisma.project.create({
      data: {
        name: "Saltmere",
        slug: "saltmere",
        ownerId: owner.userId,
        usePronouns: true,
        itemTypes: {
          create: {
            name: "Ship",
            slug: "ship",
            fieldSchema: [
              { key: "crew", label: "Crew", type: "number" },
              {
                key: "class",
                label: "Class",
                type: "select",
                options: ["Sloop", "Brig"],
              },
              { key: "history", label: "History", type: "text" },
            ],
          },
        },
        entityFieldSchemas: {
          create: {
            entityType: "CHARACTER",
            fieldSchema: [{ key: "motto", label: "Motto", type: "text" }],
          },
        },
      },
    });
  });

  const template = (by: Session, projectSlug?: string) =>
    people
      .as(by, "get", "/v1/me/imports/template")
      .query(projectSlug === undefined ? {} : { projectSlug })
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      });

  async function settled(id: string): Promise<WorldImport> {
    return vi.waitFor(
      async () => {
        const { body } = await people
          .as(owner, "get", `/v1/me/imports/${id}`)
          .expect(200);
        const busy: ImportState[] = ["READING", "SAVING"];
        if (busy.includes(body.state)) throw new Error(body.state);
        return body;
      },
      { timeout: 20_000, interval: 100 },
    );
  }

  it("brings in filled rows of every type with their fields, tags, names, and secrets", async () => {
    const { body, headers } = await template(owner, "saltmere").expect(200);
    expect(headers["content-disposition"]).toContain('"loreum-import.xlsx"');

    const file = await filled(body, {
      Characters: [
        {
          Name: "Mara Voss",
          "Other names": "The Gull, Red Mara",
          Summary: "A pilot.",
          Description: "Flies from [[Saltmere Dock]].",
          Backstory: "Born at sea.",
          Tags: "pilot, crew",
          Notes: "Give her more scenes.",
          "Secret notes": "She is a spy.",
          Age: "34",
          Pronouns: "she/her",
          Role: "Pilot",
          Motto: "Never late",
        },
        { Name: "Tomas", Secret: "yes" },
      ],
      Locations: [{ Name: "Saltmere Dock", Region: "The coast" }],
      Organizations: [{ Name: "Ember Choir", Ideology: "Song" }],
      Lore: [
        {
          Name: "Sea law",
          Category: "Law",
          Description: "Old rules.",
          "Secret notes": "Nobody follows them.",
        },
      ],
      Ship: [
        {
          Name: "Tern",
          Tags: "crew",
          Crew: "12",
          Class: "Brig",
          "History (field)": "Built in a storm",
        },
      ],
    });
    const { body: made } = await people
      .as(owner, "post", "/v1/me/imports")
      .field("projectSlug", "saltmere")
      .attach("files", file, FILE)
      .expect(201);
    const read = await settled(made.id);
    expect(read.review).toMatchObject({
      newTypes: [],
      warnings: [],
      skipped: 0,
    });
    expect(read.tables.map(({ sheet, kind }) => [sheet, kind])).toEqual([
      ["Characters", "CHARACTER"],
      ["Locations", "LOCATION"],
      ["Organizations", "ORGANIZATION"],
      ["Lore", "ARTICLE"],
      ["Ship", "TYPE:Ship"],
    ]);

    await people
      .as(owner, "post", `/v1/me/imports/${made.id}/save`)
      .expect(202);
    expect(await settled(made.id)).toMatchObject({
      state: "DONE",
      error: null,
      result: { created: 6, updated: 0, warnings: [] },
    });

    const entities = await prisma.entity.findMany({
      orderBy: { name: "asc" },
      include: {
        character: true,
        location: true,
        organization: true,
        item: { include: { itemType: true } },
        names: { orderBy: { position: "asc" } },
        entityTags: { include: { tag: true } },
      },
    });
    const [choir, mara, dock, tern, tomas] = entities;
    expect(entities.map(({ name, secret }) => [name, secret])).toEqual([
      ["Ember Choir", false],
      ["Mara Voss", false],
      ["Saltmere Dock", false],
      ["Tern", false],
      ["Tomas", true],
    ]);
    expect(mara).toMatchObject({
      summary: "A pilot.",
      description: "Flies from [[Saltmere Dock]].",
      backstory: "Born at sea.",
      notes: "Give her more scenes.",
      secrets: "She is a spy.",
      character: {
        age: "34",
        pronouns: "she/her",
        role: "Pilot",
        customFields: { motto: "Never late" },
      },
    });
    expect(mara!.names.map(({ name }) => name)).toEqual([
      "The Gull",
      "Red Mara",
    ]);
    expect(mara!.entityTags.map(({ tag }) => tag.name).sort()).toEqual([
      "crew",
      "pilot",
    ]);
    expect(dock!.location).toMatchObject({ region: "The coast" });
    expect(choir!.organization).toMatchObject({ ideology: "Song" });
    expect(tern).toMatchObject({
      backstory: null,
      item: {
        itemType: { name: "Ship" },
        fields: { crew: 12, class: "Brig", history: "Built in a storm" },
      },
    });
    expect(tomas!.character).not.toBeNull();
    const [article] = await prisma.loreArticle.findMany({
      include: { category: true },
    });
    expect(article).toMatchObject({
      title: "Sea law",
      category: { name: "Law" },
    });
    expect(article!.content).toContain("Old rules.");
    expect(article!.content).not.toContain("Nobody follows them.");
    expect(
      await prisma.textSection.findMany({ select: { body: true } }),
    ).toEqual([{ body: "Nobody follows them." }]);
  }, 60_000);

  it("gives an author the world's types, and has only the built-in ones without a world", async () => {
    const author = await people.join(owner, "saltmere", "AUTHOR", "Anselm");
    const { body } = await template(author, "saltmere").expect(200);
    expect(await headingsOf(body)).toHaveProperty("Ship");
    const plain = await template(owner).expect(200);
    expect(Object.keys(await headingsOf(plain.body))).toEqual([
      "Instructions",
      "Characters",
      "Locations",
      "Organizations",
      "Lore",
    ]);
  });

  it("is refused with a reason, and without a file, to people who can't write in the world", async () => {
    const player = await people.join(owner, "saltmere", "PLAYER", "Pia");
    const stranger = await people.signIn("Sten");
    for (const [by, status] of [
      [player, 403],
      [stranger, 404],
    ] as const) {
      const refused = await people
        .as(by, "post", "/v1/me/imports")
        .field("projectSlug", "saltmere")
        .attach("files", Buffer.from("Name\nMara"), "a.csv")
        .expect(status);
      const { body, headers } = await template(by, "saltmere").expect(status);
      expect(headers["content-type"]).toContain("application/json");
      expect(headers["content-disposition"]).toBeUndefined();
      expect(JSON.parse(body.toString()).message).toBe(refused.body.message);
    }
  });

  it("is refused for a read-only world", async () => {
    await prisma.project.update({
      where: { slug: "saltmere" },
      data: { readOnlySince: new Date("2026-12-01T00:00:00Z") },
    });
    vi.stubEnv("BILLING_ENABLED", "true");
    try {
      const { body, headers } = await template(owner, "saltmere").expect(403);
      expect(headers["content-disposition"]).toBeUndefined();
      expect(JSON.parse(body.toString()).message).toBe(WORLD_READ_ONLY_MESSAGE);
    } finally {
      vi.stubEnv("BILLING_ENABLED", "false");
    }
  });
});
