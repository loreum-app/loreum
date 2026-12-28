import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import {
  factNameKey,
  factPhrase,
  readPhrase,
  type FactRef,
} from "@loreum/references";
import type { Conversation, StoryFact } from "@loreum/types";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  clientId,
  holds,
  questWorld,
  type QuestWorld,
} from "../test/quest-world";

const HELLO = clientId("linehello");
const ARRIVE = clientId("cardarrive");
const ON = clientId("pathon");

/**
 * While a deploy switches releases, the previous one writes conditions as
 * words. A plain connection stands for it here: it doesn't tell the database
 * that it writes story_fact_uses.
 */
describe("Story facts beside the previous release (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let previous: pg.Client;
  let world: QuestWorld;

  beforeAll(async () => {
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    previous = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await previous.connect();
  });

  afterAll(async () => {
    delete process.env.QUESTS_ENABLED;
    await previous.end();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module, "VIDEO_GAME");
    await world.call("post", "/conversations", { name: "Talk" }).expect(201);
    await changeLines([{ id: HELLO, kind: "LINE", text: "Hello." }]);
  });

  const changeLines = (lines: object[]) =>
    world.call("patch", "/conversations/talk/lines", { lines }).expect(200);
  const firstLine = async () => {
    const res = await world.call("get", "/conversations/talk").expect(200);
    return (res.body as Conversation).lines[0]!;
  };
  const facts = async (): Promise<StoryFact[]> =>
    (await world.call("get", "/story-facts").expect(200)).body;
  const previousSaves = (onlyIf: string[], makesTrue: string[] = []) =>
    previous.query(
      `UPDATE "conversation_lines" SET "onlyIf" = $2, "makesTrue" = $3 WHERE "id" = $1`,
      [HELLO, onlyIf, makesTrue],
    );

  it("turns the words the previous release saves into conditions on facts", async () => {
    await world
      .call("post", "/story-facts", { name: "Approval", type: "NUMBER" })
      .expect(201);

    await previousSaves(
      ["Has the key", "Approval is at least 5"],
      ["has THE key", "Approval goes up by 2"],
    );

    const line = await firstLine();
    expect(line.onlyIf).toEqual(["Has the key", "Approval is at least 5"]);
    expect(line.makesTrue).toEqual(["Has the key", "Approval goes up by 2"]);
    expect((await facts()).map(({ name, type }) => [name, type])).toEqual([
      ["Approval", "NUMBER"],
      ["Has the key", "BOOLEAN"],
    ]);
  });

  it("reads the words of cards and paths the previous release adds", async () => {
    const quest = await world
      .call("post", "/quests", { name: "Relay" })
      .expect(201);
    await previous.query(
      `INSERT INTO "quest_nodes" ("id", "projectId", "questId", "kind", "title", "x", "y", "makesTrue")
       VALUES ($1, $2, $3, 'CHOICE', 'Decide', 0, 0, '{Arrived}')`,
      [ARRIVE, world.projectId, quest.body.id],
    );
    await previous.query(
      `INSERT INTO "quest_paths" ("id", "projectId", "questId", "fromNodeId", "label", "onlyIf")
       VALUES ($1, $2, $3, $4, 'Go', '{Arrived}')`,
      [ON, world.projectId, quest.body.id, ARRIVE],
    );

    const res = await world.call("get", "/quests/relay").expect(200);

    expect(res.body.nodes[0].makesTrue).toEqual(["Arrived"]);
    expect(res.body.paths[0].conditions).toEqual([holds("Arrived")]);
  });

  it("gives the previous release the words of what this one saves", async () => {
    await world
      .call("post", "/story-facts", { name: "Faction", type: "TEXT" })
      .expect(201);
    await changeLines([{ id: HELLO, onlyIf: ['Faction is "Guild"'] }]);

    const { rows } = await previous.query(
      `SELECT "onlyIf" FROM "conversation_lines" WHERE "id" = $1`,
      [HELLO],
    );

    expect(rows).toEqual([{ onlyIf: ['Faction is "Guild"'] }]);
  });

  it("keeps the conditions when the previous release changes only a line's text", async () => {
    const res = await world
      .call("post", "/story-facts", { name: "Approval", type: "NUMBER" })
      .expect(201);
    await changeLines([{ id: HELLO, onlyIf: ["Approval is at least 5"] }]);
    const uses = await prisma.storyFactUse.findMany();

    await previous.query(
      `UPDATE "conversation_lines" SET "text" = 'Halt.', "onlyIf" = "onlyIf" WHERE "id" = $1`,
      [HELLO],
    );

    expect(await prisma.storyFactUse.findMany()).toEqual(uses);
    expect(uses[0]!.factId).toBe(res.body.id);
  });

  it("keeps the conditions it knows when the previous release adds another", async () => {
    const key = await world
      .call("post", "/story-facts", { name: "Has the key" })
      .expect(201);
    await changeLines([{ id: HELLO, onlyIf: ["Has the key: no"] }]);

    await previousSaves(["Has the key: no", "Met the smith"]);

    const { conditions } = await firstLine();
    expect(conditions.map(({ fact, value }) => [fact.name, value])).toEqual([
      ["Has the key", false],
      ["Met the smith", true],
    ]);
    expect(conditions[0]!.fact.id).toBe(key.body.id);
  });

  it("keeps a condition that a fact is no when the previous release deletes its line and undoes that", async () => {
    await changeLines([{ id: HELLO, onlyIf: ["Has the key: no"] }]);
    const { rows } = await previous.query<{ line: object }>(
      `DELETE FROM "conversation_lines" l WHERE "id" = $1 RETURNING to_jsonb(l) AS line`,
      [HELLO],
    );

    await previous.query(
      `INSERT INTO "conversation_lines"
       SELECT * FROM jsonb_populate_record(NULL::"conversation_lines", $1)`,
      [rows[0]!.line],
    );

    const { conditions } = await firstLine();
    expect(conditions.map(({ fact, value }) => [fact.name, value])).toEqual([
      ["Has the key", false],
    ]);
  });

  it.each([
    ["Has the key", true],
    ["Has the key: no", false],
  ])(
    'reads "%s" after the fact was renamed, which an open page still sends',
    async (phrase, value) => {
      const key = await world
        .call("post", "/story-facts", { name: "Has the key" })
        .expect(201);
      await changeLines([{ id: HELLO, onlyIf: [phrase] }]);
      await world
        .call("patch", `/story-facts/${key.body.id}`, { name: "Owns the key" })
        .expect(200);

      await previousSaves([phrase, "Met the smith"]);

      const { conditions } = await firstLine();
      expect(conditions.map((use) => [use.fact.name, use.value])).toEqual([
        ["Owns the key", value],
        ["Met the smith", true],
      ]);
    },
  );

  it("doesn't let the previous release mark a fact's rename as undone, which it can't undo", async () => {
    const key = await world
      .call("post", "/story-facts", { name: "Has the key" })
      .expect(201);
    await world
      .call("patch", `/story-facts/${key.body.id}`, { name: "Owns the key" })
      .expect(200);
    const undo = `
      INSERT INTO "ledger_entries" ("id", "projectId", "operation", "targetModel", "targetId", "reversible", "actorType", "actorId")
      VALUES ('undoneentry', $1, 'UNDO', $2, $3, false, 'USER', 'someone')`;

    await expect(
      previous.query(undo, [world.projectId, "StoryFact", key.body.id]),
    ).rejects.toMatchObject({ code: "55P03" });
    await previous.query(undo, [world.projectId, "Conversation", "any"]);
  });

  it("doesn't let the previous release undo a merge in one conversation only", async () => {
    for (const name of ["Has the key", "Owns the key"]) {
      await world.call("post", "/story-facts", { name }).expect(201);
    }
    await changeLines([{ id: HELLO, onlyIf: ["Has the key"] }]);
    const [from, into] = await facts();
    await world
      .call("post", `/story-facts/${from!.id}/merge`, { intoFactId: into!.id })
      .expect(200);
    const part = await prisma.ledgerEntry.findFirstOrThrow({
      where: { targetModel: "Conversation", operationId: { not: null } },
    });

    await expect(
      previous.query(
        `INSERT INTO "ledger_entries" ("id", "projectId", "operation", "targetModel", "targetId", "undoOfEntryId", "reversible", "actorType", "actorId")
         VALUES ('undoneentry', $1, 'UNDO', 'Conversation', $2, $3, false, 'USER', 'someone')`,
        [world.projectId, part.targetId, part.id],
      ),
    ).rejects.toMatchObject({ code: "55P03" });

    await world.call("post", `/history/${part.id}/undo`).expect(200);
    expect((await firstLine()).conditions).toEqual([holds("Has the key")]);
  });

  it("lets both facts of a pair the previous release made be described and renamed", async () => {
    await previousSaves(["Has the key", "Has the key: no"]);
    for (const { id, name } of await facts()) {
      const res = await world.call("patch", `/story-facts/${id}`, {
        name,
        description: "At the gate.",
        startValue: true,
      });
      expect(res.status, res.text).toBe(200);
    }

    const [, denial] = await facts();
    await world
      .call("patch", `/story-facts/${denial!.id}`, { name: "Lost the key" })
      .expect(200);

    expect(
      (await facts()).map(({ name, description, startValue }) => ({
        name,
        description,
        startValue,
      })),
    ).toEqual(
      ["Has the key", "Lost the key"].map((name) => ({
        name,
        description: "At the gate.",
        startValue: true,
      })),
    );
  });

  it("makes a yes/no fact of its own when it uses the words of an outcome as a condition", async () => {
    await world
      .call("post", "/story-facts", { name: "Approval", type: "NUMBER" })
      .expect(201);

    await previousSaves(["Approval becomes 5"], ["Approval becomes 5"]);

    expect(await firstLine()).toMatchObject({
      onlyIf: ["Approval becomes 5 (yes or no)"],
      makesTrue: ["Approval becomes 5"],
    });
  });

  describe("the backfill", () => {
    /** As the previous release left rows before the triggers existed. */
    async function wordsWithoutFacts(onlyIf: string[]) {
      await prisma.conversationLine.update({
        where: { id: HELLO },
        data: { onlyIf },
      });
      expect((await firstLine()).conditions).toEqual([]);
    }
    const backfill = (batch = 500) =>
      previous.query(`CALL story_facts_backfill(${batch})`);

    it("reads every word once, however often and in whatever batches it runs", async () => {
      await changeLines(
        Array.from({ length: 5 }, (_, n) => ({
          id: clientId(`lineextra${n}`),
          kind: "LINE",
          text: `Line ${n}`,
        })),
      );
      await wordsWithoutFacts(["Has the key"]);
      await prisma.conversationLine.updateMany({
        where: { id: { startsWith: "lineextra" } },
        data: { onlyIf: ["HAS the key", "Met the smith"] },
      });

      await backfill(2);
      const uses = await prisma.storyFactUse.findMany({
        orderBy: { id: "asc" },
      });
      await backfill();

      expect(uses).toHaveLength(11);
      expect(
        await prisma.storyFactUse.findMany({ orderBy: { id: "asc" } }),
      ).toEqual(uses);
      expect((await facts()).map((fact) => fact.name.toLowerCase())).toEqual([
        "has the key",
        "met the smith",
      ]);
    });

    it("keeps the id each phrase had in the game data export", async () => {
      await wordsWithoutFacts(["Has the KEY", "Persuasion 14+"]);

      await backfill();

      const rows = await prisma.storyFact.findMany({
        orderBy: { nameKey: "asc" },
        select: { exportKey: true },
      });
      expect(rows).toEqual([
        { exportKey: "has the key" },
        { exportKey: "persuasion 14+" },
      ]);
    });

    it.each([
      ["first", ["Met: no", "Met"]],
      ["last", ["Met", "Met: no"]],
    ])(
      'gives a phrase that ends in ": no" its own fact and id when it comes %s',
      async (_order, phrases) => {
        await wordsWithoutFacts(phrases);

        await backfill();

        const { conditions } = await firstLine();
        expect(conditions).toEqual(phrases.map(holds));
        const keys = await prisma.storyFact.findMany({
          orderBy: { nameKey: "asc" },
          select: { exportKey: true },
        });
        expect(keys).toEqual([{ exportKey: "met" }, { exportKey: "met: no" }]);
        // "Met" can't be no while another fact has those words.
        const res = await world
          .call("patch", "/conversations/talk/lines", {
            lines: [
              {
                id: HELLO,
                conditions: [
                  {
                    factId: conditions.find(({ fact }) => fact.name === "Met")!
                      .fact.id,
                    operator: "EQUALS",
                    value: false,
                  },
                ],
              },
            ],
          })
          .expect(409);
        expect(res.body.message).toBe(
          '"Met: no" is the name of another fact, so a condition or outcome can\'t say it about "Met". Rename the fact "Met: no" on the Story facts page first.',
        );
      },
    );

    it("finishes when someone is writing a line meanwhile", async () => {
      await wordsWithoutFacts(["Has the key"]);
      const writer = new pg.Client({
        connectionString: process.env.DATABASE_URL,
      });
      await writer.connect();
      try {
        await writer.query("BEGIN");
        await writer.query(
          `UPDATE "conversation_lines" SET "onlyIf" = '{Met the smith}' WHERE "id" = $1`,
          [HELLO],
        );
        const running = backfill();
        await writer.query("COMMIT");
        await running;
      } finally {
        await writer.end();
      }

      expect((await firstLine()).conditions).toEqual([holds("Met the smith")]);
    });
  });

  describe("undoing a change the previous release recorded", () => {
    /**
     * Makes a line's conditions `onlyIf`, removes them, and leaves the entry of
     * the removal as the previous release writes one: with words, and recorded
     * before the facts were made from them.
     */
    async function removedBefore(
      onlyIf: string[],
      { upgraded = false }: { upgraded?: boolean } = {},
    ) {
      await changeLines([{ id: HELLO, onlyIf: [] }]);
      await previousSaves(onlyIf);
      const emptied = await changeLines([{ id: HELLO, onlyIf: [] }]);
      const id = emptied.headers["loreum-history-entry"] as string;
      const entry = await prisma.ledgerEntry.findUniqueOrThrow({
        where: { id },
      });
      const { storyFacts, ...restoreData } = entry.restoreData as Record<
        string,
        object
      >;
      expect(storyFacts).toBeDefined();
      await prisma.ledgerEntry.update({
        where: { id },
        data: { restoreData },
      });
      if (!upgraded) {
        await prisma.ledgerEntry.updateMany({
          where: { targetModel: "Conversation" },
          data: { createdAt: new Date("2026-01-01") },
        });
      }
      return emptied;
    }
    const factId = async (name: string) =>
      (await facts()).find((fact) => fact.name === name)!.id;
    const rename = async (from: string, name: string) =>
      world
        .call("patch", `/story-facts/${await factId(from)}`, { name })
        .expect(200);
    const undone = async (
      change: Awaited<ReturnType<typeof removedBefore>>,
    ) => {
      const res = await world.undo(change);
      expect(res.status, res.text).toBe(200);
      return (await firstLine()).conditions;
    };

    it("puts its conditions back from their words", async () => {
      const change = await removedBefore(["Has the key"]);

      expect(await undone(change)).toEqual([holds("Has the key")]);
    });

    it("finds a fact that was renamed since, also when a new one has its old name", async () => {
      const change = await removedBefore(["Has the key"]);
      await rename("Has the key", "Owns the key");
      await rename("Owns the key", "Holds the key");
      await world.call("post", "/story-facts", { name: "Has the key" });

      expect(await undone(change)).toEqual([holds("Holds the key")]);
      expect(await facts()).toHaveLength(2);
    });

    it("finds the fact that a merge kept", async () => {
      const change = await removedBefore(["Has the key"]);
      await world.call("post", "/story-facts", { name: "Owns the key" });
      await world
        .call("post", `/story-facts/${await factId("Has the key")}/merge`, {
          intoFactId: await factId("Owns the key"),
        })
        .expect(200);

      expect(await undone(change)).toEqual([holds("Owns the key")]);
    });

    it("finds a number that was renamed since", async () => {
      await world
        .call("post", "/story-facts", { name: "Approval", type: "NUMBER" })
        .expect(201);
      const change = await removedBefore(["Approval is at least 5"], {
        upgraded: true,
      });
      await rename("Approval", "Trust");

      await undone(change);

      expect((await firstLine()).onlyIf).toEqual(["Trust is at least 5"]);
    });

    it("finds the fact that had the name then when two have had it", async () => {
      await previousSaves(["Has the key"]);
      await rename("Has the key", "Owns the key");
      await world.call("post", "/story-facts", { name: "Lost the key" });
      await rename("Lost the key", "Has the key");
      const change = await removedBefore(["Has the key"], { upgraded: true });
      await rename("Has the key", "Found the key");

      expect(await undone(change)).toEqual([holds("Found the key")]);
    });

    it("refuses to bring back a name that others use to say no, and says where", async () => {
      const change = await removedBefore(["Has the key: no"]);
      // As if the upgrade had never seen these words.
      await prisma.storyFact.deleteMany();
      await world.call("post", "/conversations", { name: "Gate" }).expect(201);
      await world
        .call("patch", "/conversations/gate/lines", {
          lines: [
            {
              id: clientId("lineguard"),
              kind: "LINE",
              text: "Halt.",
              onlyIf: ["Has the key: no"],
            },
          ],
        })
        .expect(200);

      const res = await world.undo(change).expect(409);

      expect(res.body.message).toBe(
        'This change can\'t be undone: conditions or outcomes in the conversation "Gate" already use "Has the key: no" to say that "Has the key" is no. Rename "Has the key" on the Story facts page first.',
      );
      await rename("Has the key", "Owns the key");
      expect(await undone(change)).toEqual([holds("Has the key: no")]);
    });

    it("refuses to say that a fact is no beside another with those words as its name", async () => {
      // To the previous release these words are a phrase of their own.
      await previousSaves(["Has the key: no"]);
      await changeLines([{ id: HELLO, onlyIf: [] }]);
      const deleted = await world
        .call("delete", `/story-facts/${await factId("Has the key: no")}`)
        .expect(204);
      await world.call("post", "/story-facts", { name: "Has the key" });
      // From here on they mean that the fact is no.
      await changeLines([{ id: HELLO, onlyIf: ["Has the key: no"] }]);
      const change = await removedBefore(["Has the key: no"], {
        upgraded: true,
      });
      await world.undo(deleted).expect(200);

      const res = await world.undo(change).expect(409);

      expect(res.body.message).toBe(
        '"Has the key: no" is the name of another fact, so a condition or outcome can\'t say it about "Has the key". Rename the fact "Has the key: no" on the Story facts page first.',
      );
      expect((await firstLine()).conditions).toEqual([]);
      await rename("Has the key: no", "Lost the key");
      expect(await undone(change)).toEqual([
        { ...holds("Has the key"), value: false },
      ]);
    });

    it("finds a fact that was made again after it was deleted", async () => {
      const change = await removedBefore(["Has the key"], { upgraded: true });
      await world
        .call("delete", `/story-facts/${await factId("Has the key")}`)
        .expect(204);
      await world.call("post", "/story-facts", { name: "Has the key" });

      expect(await undone(change)).toEqual([holds("Has the key")]);
      expect(await facts()).toHaveLength(1);
    });

    it("refuses when the fact was deleted since, until it is back", async () => {
      const change = await removedBefore(["Has the key"]);
      const id = await factId("Has the key");
      await rename("Has the key", "Owns the key");
      const deleted = await world
        .call("delete", `/story-facts/${id}`)
        .expect(204);

      const res = await world.undo(change).expect(409);

      expect(res.body.message).toBe(
        'This change can\'t be undone: it depends on the story fact "Owns the key", which no longer exists. Undo the deletion of that fact first.',
      );
      await world.undo(deleted).expect(200);
      expect(await undone(change)).toEqual([holds("Owns the key")]);
    });

    it("makes and records a fact for words that were gone before the upgrade", async () => {
      const change = await removedBefore(["Has the key: no"]);
      // As if the upgrade had never seen these words.
      await prisma.storyFact.deleteMany();

      expect(await undone(change)).toEqual([holds("Has the key: no")]);
      expect(
        await prisma.ledgerEntry.count({
          where: { targetModel: "StoryFact", operation: "CREATE" },
        }),
      ).toBe(1);
    });
  });

  it("reads words in the database as the editors do", async () => {
    for (const [name, type] of [
      ["Approval", "NUMBER"],
      ["Approval is at least", "NUMBER"],
      ["Faction", "TEXT"],
      ["Has the key", "BOOLEAN"],
      ["Gold is 5", "BOOLEAN"],
      ["Élan", "NUMBER"],
    ]) {
      await world.call("post", "/story-facts", { name, type }).expect(201);
    }
    // The database reads ": no" once something uses the fact that way.
    await changeLines([{ id: HELLO, onlyIf: ["Has the key: no"] }]);
    const known = await prisma.storyFact.findMany();
    const byKey = new Map(
      known.map((fact): [string, FactRef] => [
        factNameKey(fact.name),
        { id: fact.id, name: fact.name, type: fact.type, startValue: "" },
      ]),
    );

    const phrases = [
      "has the KEY",
      " Has the key: no ",
      "Has the key: No",
      "Approval is 5",
      "approval IS 5",
      "Approval is at least 5",
      "Approval is at least is 5",
      "Approval is not -2.5",
      "Approval is 5.0",
      "Approval is 05",
      "Approval is 1.2345",
      "Approval is 1000000001",
      "Approval is five",
      "Approval  is 5",
      "Approval",
      "Approval goes up by 3",
      "Approval becomes 0",
      'Faction is "Guild"',
      'Faction is "a "b" is "c""',
      'Faction is ""',
      "Faction is Guild",
      'Faction becomes "Crown"',
      "Gold is 5",
      "Gold is 6",
      "élan is less than 2",
      "Nobody knows",
    ];
    for (const phrase of phrases) {
      for (const part of ["condition", "outcome"] as const) {
        const { rows } = await previous.query(
          `SELECT * FROM story_facts_read_phrase($1, $2, $3)`,
          [world.projectId, phrase, part === "condition"],
        );
        const reading = readPhrase(byKey, phrase, part);
        expect(rows, `${part}: ${phrase}`).toEqual(
          reading
            ? [
                {
                  factId: reading.fact.id,
                  operator: reading.operator,
                  value: String(reading.value),
                },
              ]
            : [],
        );
        if (reading) {
          const again = readPhrase(byKey, factPhrase(reading as never), part);
          expect(again).toEqual(reading);
        }
      }
    }
  });
});
