import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { WorldRestore } from "@loreum/types";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { recordedTables } from "../audit/record-snapshot";
import {
  AUTHORS_TEXTS,
  OPEN_NAMES,
  OPEN_TEXTS,
} from "../audit/words-now-secret";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { latestChange, restoresOf } from "../test/restores";

const WORDS = "The king murdered his brother.";
const FLAGS = [
  "QUESTS_ENABLED",
  "COLLABORATION_ENABLED",
  "SECRET_SECTIONS_ENABLED",
  "WORLD_RESTORE_ENABLED",
];
const section = "king".padEnd(24, "0");

describe("Words that were moved into a secret since the moment (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  const { previewBefore, confirm, settled } = restoresOf((...request) =>
    world.call(...request),
  );

  beforeAll(async () => {
    for (const flag of FLAGS) vi.stubEnv(flag, "true");
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
  });

  const save = async (
    method: "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
  ) => {
    const res = await world.call(method, path, body);
    if (res.status >= 300) {
      throw new Error(`${path}: ${res.status} ${res.text}`);
    }
    return latestChange(prisma, world.projectId);
  };
  const choose = async (
    { id, preview }: WorldRestore,
    choice: "keep" | "restore",
  ) => {
    const texts = Object.fromEntries(
      preview!.exposures.map(({ key }) => [key, choice]),
    );
    const { body } = await world
      .call("patch", `/restores/${id}`, { texts })
      .expect(200);
    return confirm(await settled(body.id as string));
  };
  const asked = ({ preview }: WorldRestore) =>
    preview!.exposures.map(({ record, passages, comesBack }) => ({
      name: record.name,
      passages,
      comesBack,
    }));

  /** Where an author can put words that readers must not find. */
  const PLACES: [string, () => Promise<unknown>][] = [
    ["its own notes", () => save("patch", "/entities/mira", { notes: WORDS })],
    [
      "its own secrets",
      () => save("patch", "/entities/mira", { secrets: `Sh. ${WORDS}` }),
    ],
    [
      "another record that is secret",
      () =>
        save("post", "/lore", { title: "Plans", content: WORDS, secret: true }),
    ],
    [
      "a secret section of another record",
      () =>
        save("post", "/lore", {
          title: "Plans",
          content: `Open.\n\n<!-- loreum:section ${section} -->`,
          sections: [{ id: section, field: "content", body: WORDS }],
        }),
    ],
    [
      "the notes of a quest",
      () => save("post", "/quests", { name: "Relay", notes: WORDS }),
    ],
    [
      "a secret status change",
      async () => {
        const { body } = await world
          .call("post", "/timeline", { name: "Landing", date: "1200-04-02" })
          .expect(201);
        await save("patch", "/entities/mira", {
          statuses: [{ status: WORDS, eventId: body.id, secret: true }],
        });
      },
    ],
  ];

  it.each(PLACES)("asks when they are in %s", async (_place, move) => {
    await world.entity("CHARACTER", "Mira", { description: WORDS });
    const from = await save("patch", "/entities/mira", {
      description: "Dives.",
    });
    await move();

    const preview = await previewBefore(from);

    expect(asked(preview)).toEqual([
      { name: "Mira", passages: [WORDS], comesBack: false },
    ]);
    await world
      .call("post", `/restores/${preview.id}/apply`, {
        seen: preview.preview!.seen,
      })
      .expect(400);
  });

  it("asks when the secret record that got them was deleted again", async () => {
    await world.entity("CHARACTER", "Mira", { description: WORDS });
    const from = await save("patch", "/entities/mira", { description: "" });
    await save("post", "/lore", {
      title: "Plans",
      content: WORDS,
      secret: true,
    });
    await save("delete", "/lore/plans");

    expect(asked(await previewBefore(from))).toMatchObject([
      { passages: [WORDS] },
    ]);
  });

  it("doesn't ask about words that readers can still read in the record", async () => {
    await world.entity("CHARACTER", "Mira", { description: WORDS });
    const from = await save("patch", "/entities/mira", {
      description: `${WORDS} He fled.`,
    });
    await save("patch", "/entities/mira", { notes: WORDS });

    expect(asked(await previewBefore(from))).toEqual([]);
  });

  it("doesn't ask about a text that only authors read", async () => {
    await world.entity("CHARACTER", "Mira", { notes: WORDS });
    const from = await save("patch", "/entities/mira", { notes: "Nothing." });
    await save("patch", "/entities/mira", { secrets: WORDS });

    expect(asked(await previewBefore(from))).toEqual([]);
  });

  it("doesn't ask about a record that is secret now", async () => {
    await world.entity("CHARACTER", "Mira", { description: WORDS });
    const from = await save("patch", "/entities/mira", {
      description: "Dives.",
      notes: WORDS,
      secret: true,
    });

    expect(asked(await previewBefore(from))).toEqual([]);
  });

  it("asks about a sentence of two words when a secret of the record has it alone", async () => {
    await world.entity("CHARACTER", "Mira", {
      description: "She lies. She dives.",
    });
    await world.entity("CHARACTER", "Kael", { notes: "She dives." });
    const from = await save("patch", "/entities/mira", {
      description: "Nothing.",
      notes: "She lies.",
    });

    expect(asked(await previewBefore(from))).toMatchObject([
      { passages: ["She lies."] },
    ]);
  });

  it("asks about a name that is the name of a secret now", async () => {
    await world.entity("CHARACTER", "The Gull");
    const from = await save("patch", "/entities/the-gull", { name: "Mira" });
    await world.entity("CHARACTER", "The Gull", { secret: true });

    const preview = await previewBefore(from);
    expect(asked(preview)).toMatchObject([
      { name: "The Gull", passages: ["The Gull"] },
    ]);
    await choose(preview, "keep");

    expect(
      await prisma.entity.findMany({ select: { name: true, slug: true } }),
    ).toEqual([{ name: "Mira", slug: "mira" }]);
  });

  it("keeps today's other name when the earlier one is the name of a secret now", async () => {
    const event = await world
      .call("post", "/timeline", { name: "Landing", date: "1200-04-02" })
      .expect(201);
    const start = { eventId: event.body.id as string };
    await world.entity("CHARACTER", "Mira", {
      names: [{ name: "The Gull", start }],
    });
    const { id } = await prisma.entityName.findFirstOrThrow();
    const from = await save("patch", "/entities/mira", {
      names: [{ id, name: "The Diver", start }],
    });
    await world.entity("CHARACTER", "The Gull", { secret: true });

    const preview = await previewBefore(from);
    expect(asked(preview)).toMatchObject([
      { name: "Mira", passages: ["The Gull"] },
    ]);
    await choose(preview, "keep");

    expect(
      await prisma.entityName.findMany({ select: { name: true, slug: true } }),
    ).toEqual([{ name: "The Diver", slug: "the-diver" }]);
  });

  describe("that name a level line of a skill tree", () => {
    const tree = { type: "skill", link: null };
    let spark = "";
    const lines = () =>
      prisma.treeLevel.findMany({
        orderBy: { forward: "asc" },
        select: { forward: true, level: true, name: true },
      });
    const addLine = (line: object) =>
      save("post", "/relationships/tree/levels", {
        ...tree,
        ...line,
        others: [{ entityId: spark, forward: 0, side: 0 }],
      });
    const moveSpark = (side: number) =>
      save("put", "/relationships/tree/places", {
        ...tree,
        moved: [{ entityId: spark, forward: 0, side }],
        others: [],
      });

    beforeEach(async () => {
      const { body } = await world
        .call("post", "/entity-types", { name: "Skill" })
        .expect(201);
      ({ id: spark } = await world.entity("ITEM", "Spark", {
        item: { itemTypeId: body.id },
      }));
      await addLine({ level: 5, forward: 100 });
      await addLine({ name: "The Gull", forward: 200 });
    });

    /** Gives the line another name, and its first name to a secret record. */
    const renameLine = async () => {
      const { id } = await prisma.treeLevel.findFirstOrThrow({
        where: { name: "The Gull" },
      });
      const from = await save("patch", `/relationships/tree/levels/${id}`, {
        ...tree,
        name: "Bronze Age",
      });
      await world.entity("CHARACTER", "The Gull", { secret: true });
      return from;
    };

    it("leaves the tree as it is now when the author keeps them from readers", async () => {
      const from = await renameLine();
      await addLine({ name: "Iron Age", forward: 300 });
      await moveSpark(40);

      const preview = await previewBefore(from);
      expect(asked(preview)).toEqual([
        { name: "Skill", passages: ["The Gull"], comesBack: false },
      ]);
      await choose(preview, "keep");

      expect(await lines()).toEqual([
        { forward: 100, level: 5, name: null },
        { forward: 200, level: null, name: "Bronze Age" },
        { forward: 300, level: null, name: "Iron Age" },
      ]);
      expect((await prisma.treePlace.findFirstOrThrow()).side).toBe(40);
    });

    it("takes a card out of the kept tree when its record goes away", async () => {
      const from = await renameLine();
      const { itemTypeId } = await prisma.item.findFirstOrThrow();
      const ember = await world.entity("ITEM", "Ember", {
        item: { itemTypeId },
      });
      await save("put", "/relationships/tree/places", {
        ...tree,
        moved: [{ entityId: ember.id, forward: 150, side: 0 }],
        others: [],
      });

      await choose(await previewBefore(from), "keep");

      expect(
        await prisma.treePlace.findMany({ select: { entityId: true } }),
      ).toEqual([{ entityId: spark }]);
    });

    it("shows them again when the author says so", async () => {
      const from = await renameLine();

      await choose(await previewBefore(from), "restore");

      expect((await lines()).map(({ name }) => name)).toEqual([
        null,
        "The Gull",
      ]);
    });

    it("brings a deleted tree back without them when the author keeps them from readers", async () => {
      const from = await save("delete", "/entity-types/skill?entities=delete");
      await world.entity("CHARACTER", "The Gull", { secret: true });

      const preview = await previewBefore(from);
      expect(asked(preview)).toEqual([
        { name: "Skill", passages: ["The Gull"], comesBack: true },
      ]);
      await choose(preview, "keep");

      expect(await lines()).toEqual([{ forward: 100, level: 5, name: null }]);
      expect(await prisma.treePlace.count()).toBe(1);
    });
  });

  it("leaves the texts as they are now when the author says so", async () => {
    await world.entity("CHARACTER", "Mira", {
      summary: WORDS,
      description: "Then.",
    });
    const from = await save("patch", "/entities/mira", {
      summary: "Dives.",
      description: "Now.",
      notes: WORDS,
    });

    await choose(await previewBefore(from), "keep");

    expect(await prisma.entity.findFirstOrThrow()).toMatchObject({
      summary: "Dives.",
      description: "Now.",
    });
  });

  it("shows them again when the author says so", async () => {
    await world.entity("CHARACTER", "Mira", { summary: WORDS });
    const from = await save("patch", "/entities/mira", {
      summary: "Dives.",
      notes: WORDS,
    });

    await choose(await previewBefore(from), "restore");

    expect(await prisma.entity.findFirstOrThrow()).toMatchObject({
      summary: WORDS,
    });
  });

  it("brings a deleted record back secret when the author keeps its words from readers", async () => {
    await save("patch", "", { visibility: "PUBLIC" });
    await save("post", "/lore", { title: "Tides", content: WORDS });
    const from = await save("delete", "/lore/tides");
    await save("post", "/lore", {
      title: "Plans",
      content: WORDS,
      secret: true,
    });

    const preview = await previewBefore(from);
    expect(asked(preview)).toEqual([
      { name: "Tides", passages: [WORDS], comesBack: true },
    ]);
    await choose(preview, "keep");

    expect(
      await prisma.loreArticle.findMany({
        select: { title: true, content: true, secret: true },
      }),
    ).toEqual([{ title: "Tides", content: WORDS, secret: true }]);
  });

  it("points restored links at a name that stays", async () => {
    await world.entity("CHARACTER", "The Gull");
    await save("post", "/lore", {
      title: "Tides",
      content: "[[The Gull]] dives.",
    });
    const from = await save("patch", "/entities/the-gull", { name: "Mira" });
    await world.entity("CHARACTER", "The Gull", { secret: true });
    await save("patch", "/lore/tides", { content: "Nothing." });

    await choose(await previewBefore(from), "keep");

    expect((await prisma.loreArticle.findFirstOrThrow()).content).toBe(
      "[[Mira]] dives.",
    );
  });

  it("never quotes a member's private note", async () => {
    await world.entity("CHARACTER", "Mira", { description: WORDS });
    const from = await save("patch", "/entities/mira", { description: "" });
    const vela = await world.join("PLAYER", "Vela");
    await prisma.memberNote.create({
      data: {
        projectId: world.projectId,
        authorUserId: vela.userId,
        title: "Mine",
        body: WORDS,
      },
    });

    expect(asked(await previewBefore(from))).toEqual([]);
  });

  it("gives no preview while the search index lacks secrets", async () => {
    await world.entity("CHARACTER", "Mira", { description: WORDS });
    const from = await save("patch", "/entities/mira", { description: "" });
    const source = "entities";
    await prisma.searchFill.create({ data: { source } });
    try {
      const { body } = await world
        .call("post", "/restores", { beforeEntryId: from })
        .expect(201);

      const ended = await settled(body.id as string);
      expect(ended.status).toBe("failed");
      expect(ended.message).toMatch(/still preparing the search index/);
    } finally {
      await prisma.searchFill.deleteMany({ where: { source } });
    }
  });

  it("knows of each text whether the search index lets readers find it", async () => {
    const databaseName = new Map(
      recordedTables().map(({ table, name }) => [table, name]),
    );
    for (const [table, columns] of [
      ...Object.entries(OPEN_TEXTS),
      ...Object.entries(AUTHORS_TEXTS),
      ...Object.entries(OPEN_NAMES).map(([each, name]) => [each, [name]]),
    ] as [keyof typeof OPEN_TEXTS, string[]][]) {
      // The index leaves these out.
      if (["project", "entityImage", "treeLevel"].includes(table)) continue;
      const row = Object.fromEntries(
        columns.map((column) => [
          column,
          ["customFields", "fields", "infobox", "beats"].includes(column)
            ? { some: `${column} words` }
            : `${column} words`,
        ]),
      );
      const parts = await prisma.$queryRaw<
        { txt: string; authors_only: boolean }[]
      >`SELECT "txt", "authors_only" FROM search_parts(
          ${databaseName.get(table)}, ${JSON.stringify({ id: "a", ...row })}::jsonb)
        WHERE "txt" IS NOT NULL`;
      const isAuthors = columns === AUTHORS_TEXTS[table];
      for (const column of columns) {
        expect(
          parts.filter(({ txt }) => txt === `${column} words`),
          `${table}.${column}`,
        ).toEqual([{ txt: `${column} words`, authors_only: isAuthors }]);
      }
    }
  });
});
