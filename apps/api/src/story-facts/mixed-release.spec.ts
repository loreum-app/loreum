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

  it("restores a change the previous release recorded, by reading its words", async () => {
    const changed = await changeLines([{ id: HELLO, onlyIf: ["Has the key"] }]);
    const emptied = await changeLines([{ id: HELLO, onlyIf: [] }]);
    const id = emptied.headers["loreum-history-entry"] as string;
    const entry = await prisma.ledgerEntry.findUniqueOrThrow({ where: { id } });
    const { storyFacts, ...restoreData } = entry.restoreData as Record<
      string,
      object
    >;
    expect(storyFacts).toBeDefined();
    await prisma.ledgerEntry.update({
      where: { id },
      data: { restoreData },
    });

    await world.undo(emptied).expect(200);

    expect((await firstLine()).conditions).toEqual([holds("Has the key")]);
    expect(changed.body.lines[0].conditions).toEqual([holds("Has the key")]);
  });

  it("reads words in the database as the editors do", async () => {
    for (const [name, type] of [
      ["Approval", "NUMBER"],
      ["Approval is at least", "NUMBER"],
      ["Faction", "TEXT"],
      ["Has the key", "BOOLEAN"],
      ["Gold is 5", "BOOLEAN"],
      ["Gold", "NUMBER"],
      ["Élan", "NUMBER"],
    ]) {
      await world.call("post", "/story-facts", { name, type }).expect(201);
    }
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
