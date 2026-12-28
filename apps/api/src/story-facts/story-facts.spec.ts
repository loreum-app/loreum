import { Logger, type INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { Conversation, Quest, StoryFact } from "@loreum/types";
import type { Test } from "supertest";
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
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  clientId,
  holds,
  makes,
  questWorld,
  type QuestWorld,
} from "../test/quest-world";

const ARRIVE = clientId("cardarrive");
const DECIDE = clientId("carddecide");
const TRADE = clientId("pathtrade");
const FIGHT = clientId("pathfight");
const HELLO = clientId("linehello");

describe("Story facts (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;

  beforeAll(async () => {
    process.env.QUESTS_ENABLED = "true";
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    delete process.env.QUESTS_ENABLED;
    delete process.env.COLLABORATION_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  /** The quest "Relay" with a step and a choice, and the conversation "Talk". */
  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module, "VIDEO_GAME");
    await world.call("post", "/quests", { name: "Relay" }).expect(201);
    await changeFlow({
      nodes: [
        { id: ARRIVE, kind: "STEP", title: "Arrive" },
        { id: DECIDE, kind: "CHOICE", title: "Decide", y: 200 },
      ],
      paths: [
        { id: TRADE, fromNodeId: DECIDE, label: "Trade" },
        { id: FIGHT, fromNodeId: DECIDE, label: "Fight" },
      ],
    }).expect(200);
    await world.call("post", "/conversations", { name: "Talk" }).expect(201);
    await changeLines([{ id: HELLO, kind: "LINE", text: "Hello." }]).expect(
      200,
    );
  });

  const changeFlow = (change: object) =>
    world.call("patch", "/quests/relay/flow", change);
  const changeLines = (lines: object[]) =>
    world.call("patch", "/conversations/talk/lines", { lines });

  async function create(name: string, rest: object = {}): Promise<StoryFact> {
    const res = await world.call("post", "/story-facts", { name, ...rest });
    expect(res.status, res.text).toBe(201);
    return res.body;
  }
  const facts = async (): Promise<StoryFact[]> =>
    (await world.call("get", "/story-facts").expect(200)).body;
  const quest = async (): Promise<Quest> =>
    (await world.call("get", "/quests/relay").expect(200)).body;
  const talk = async (): Promise<Conversation> =>
    (await world.call("get", "/conversations/talk").expect(200)).body;
  const card = async (id: string) =>
    (await quest()).nodes.find((node) => node.id === id)!;
  const option = async (id: string) =>
    (await quest()).paths.find((path) => path.id === id)!;
  const historyCount = () =>
    prisma.ledgerEntry.count({ where: { projectId: world.projectId } });

  describe("a fact", () => {
    it("starts at no, 0, or no text unless its author chooses a value", async () => {
      await create("Has the vault key");
      await create("Approval", { type: "NUMBER" });
      await create("Faction", { type: "TEXT" });
      await create("Gold", {
        type: "NUMBER",
        startValue: 12.5,
        description: " In the purse. ",
      });

      expect(
        (await facts()).map((fact) => [
          fact.name,
          fact.type,
          fact.startValue,
          fact.description,
        ]),
      ).toEqual([
        ["Approval", "NUMBER", 0, null],
        ["Faction", "TEXT", "", null],
        ["Gold", "NUMBER", 12.5, "In the purse."],
        ["Has the vault key", "BOOLEAN", false, null],
      ]);
    });

    it.each<[string, object, string]>([
      [
        "a number as the start of a yes/no fact",
        { name: "Met the smith", startValue: 1 },
        "The starting value must be yes or no.",
      ],
      [
        "a number sent as text",
        { name: "Approval", type: "NUMBER", startValue: "5" },
        "The starting value must be a number.",
      ],
      [
        "a number with four decimals",
        { name: "Approval", type: "NUMBER", startValue: 0.1234 },
        "The starting value can have at most 3 decimals.",
      ],
      ["a blank name", { name: "  " }, "A fact needs a name."],
      [
        "a name that reads as the opposite of a yes/no fact",
        { name: "Met the smith: no" },
        "The name of a fact can't end with \": no\", which says that a yes/no fact doesn't hold.",
      ],
    ])("refuses %s", async (_what, body, message) => {
      const res = await world.call("post", "/story-facts", body).expect(400);

      expect(res.body.message).toBe(message);
      expect(await prisma.storyFact.count()).toBe(0);
    });

    it("refuses a name another fact has, ignoring case", async () => {
      await create("Approval", { type: "NUMBER" });

      const res = await world
        .call("post", "/story-facts", { name: " APPROVAL " })
        .expect(409);

      expect(res.body.message).toBe(
        'This world already has a fact called "Approval".',
      );
    });

    it("is made once when two people make it at the same moment", async () => {
      const both = await Promise.all([
        world.call("post", "/story-facts", { name: "Met the smith" }),
        world.call("post", "/story-facts", { name: "met the smith" }),
      ]);

      expect(both.map((res) => res.status).sort()).toEqual([201, 409]);
      expect(await prisma.storyFact.count()).toBe(1);
    });
  });

  describe("in conditions and outcomes", () => {
    it("is checked and changed by id, with an operator for its type", async () => {
      const approval = await create("Approval", { type: "NUMBER" });
      const faction = await create("Faction", { type: "TEXT" });

      await changeFlow({
        nodes: [
          {
            id: ARRIVE,
            outcomes: [
              { factId: approval.id, operator: "ADD", value: 2 },
              { factId: faction.id, operator: "SET", value: "Guild" },
            ],
          },
        ],
        paths: [
          {
            id: TRADE,
            conditions: [
              { factId: approval.id, operator: "AT_LEAST", value: 2 },
              { factId: faction.id, operator: "NOT_EQUALS", value: "Crown" },
            ],
          },
        ],
      }).expect(200);

      const approvalRef = {
        id: approval.id,
        name: "Approval",
        type: "NUMBER",
        startValue: 0,
      };
      const factionRef = {
        id: faction.id,
        name: "Faction",
        type: "TEXT",
        startValue: "",
      };
      expect(await card(ARRIVE)).toMatchObject({
        outcomes: [
          { fact: approvalRef, operator: "ADD", value: 2 },
          { fact: factionRef, operator: "SET", value: "Guild" },
        ],
        makesTrue: ["Approval goes up by 2", 'Faction becomes "Guild"'],
      });
      expect(await option(TRADE)).toMatchObject({
        conditions: [
          { fact: approvalRef, operator: "AT_LEAST", value: 2 },
          { fact: factionRef, operator: "NOT_EQUALS", value: "Crown" },
        ],
        onlyIf: ["Approval is at least 2", 'Faction is not "Crown"'],
      });
    });

    it("is read from words, which make a new yes/no fact when they name none", async () => {
      await create("Approval", { type: "NUMBER" });

      await changeLines([
        {
          id: HELLO,
          onlyIf: [" approval is more than 3 ", "Met the smith", ""],
          makesTrue: ["met THE smith: no", "Approval goes down by 1.5"],
        },
      ]).expect(200);

      const [line] = (await talk()).lines;
      expect(line!.onlyIf).toEqual([
        "Approval is more than 3",
        "Met the smith",
      ]);
      expect(line!.makesTrue).toEqual([
        "Met the smith: no",
        "Approval goes down by 1.5",
      ]);
      expect((await facts()).map((fact) => fact.name)).toEqual([
        "Approval",
        "Met the smith",
      ]);
    });

    it("drops a repeated condition and adds up repeated additions", async () => {
      const approval = await create("Approval", { type: "NUMBER" });
      const more = { factId: approval.id, operator: "ADD", value: 1 };
      const enough = { factId: approval.id, operator: "AT_LEAST", value: 1 };

      await changeLines([
        { id: HELLO, conditions: [enough, enough], outcomes: [more, more] },
      ]).expect(200);

      const [line] = (await talk()).lines;
      expect(line!.onlyIf).toEqual(["Approval is at least 1"]);
      expect(line!.makesTrue).toEqual(["Approval goes up by 2"]);
    });

    it.each<[string, (ids: Record<string, string>) => object, string]>([
      [
        "comparing the size of a yes/no fact",
        ({ key }) => ({
          conditions: [{ factId: key, operator: "AT_LEAST", value: true }],
        }),
        '"Has the key" is a yes/no fact, so a condition on it can use EQUALS, not AT_LEAST.',
      ],
      [
        "adding to a text",
        ({ faction }) => ({
          outcomes: [{ factId: faction, operator: "ADD", value: "Guild" }],
        }),
        '"Faction" is a text, so an outcome on it can use SET, not ADD.',
      ],
      [
        "a text as the value of a number",
        ({ approval }) => ({
          conditions: [{ factId: approval, operator: "EQUALS", value: "5" }],
        }),
        'The value for "Approval" must be a number, because it is a number.',
      ],
      [
        "an empty text",
        ({ faction }) => ({
          conditions: [{ factId: faction, operator: "EQUALS", value: "" }],
        }),
        'The value for "Faction" can\'t be empty, because it is a text.',
      ],
      [
        "a fact the world doesn't have",
        () => ({
          conditions: [
            { factId: "elsewhere", operator: "EQUALS", value: true },
          ],
        }),
        'factId "elsewhere" is not a story fact in this world.',
      ],
      [
        "the bare name of a number",
        () => ({ onlyIf: ["approval"] }),
        '"Approval" is a number, so a condition or outcome also needs a value, such as "Approval is 5".',
      ],
      [
        "both forms of one list",
        ({ key }) => ({
          conditions: [{ factId: key, operator: "EQUALS", value: true }],
          onlyIf: ["Has the key"],
        }),
        "Send either conditions or onlyIf.",
      ],
      [
        "21 conditions",
        () => ({ onlyIf: Array.from({ length: 21 }, (_, i) => `Fact ${i}`) }),
        "A list holds at most 20 conditions or outcomes.",
      ],
      [
        "words of 201 characters that name no fact",
        () => ({ onlyIf: ["a".repeat(201)] }),
        `In the line "Halt." of the conversation "Talk", "${"a".repeat(60)}…" is too long. A condition or outcome can have at most 200 characters with its fact's name and value. Shorten the value there, or the fact's name on the Story facts page.`,
      ],
    ])("refuses %s and saves nothing", async (_what, uses, message) => {
      const ids = {
        key: (await create("Has the key")).id,
        approval: (await create("Approval", { type: "NUMBER" })).id,
        faction: (await create("Faction", { type: "TEXT" })).id,
      };
      const entries = await historyCount();

      const res = await changeLines([
        { id: HELLO, text: "Halt.", ...uses(ids) },
      ]).expect(400);

      expect(res.body.message).toBe(message);
      expect((await talk()).lines[0]).toMatchObject({
        text: "Hello.",
        conditions: [],
        outcomes: [],
      });
      expect(await prisma.storyFact.count()).toBe(3);
      expect(await historyCount()).toBe(entries);
    });

    it("doesn't use another world's fact", async () => {
      const other = await prisma.project.create({
        data: {
          name: "Other",
          slug: "other",
          ownerId: world.owner.userId,
          kind: "VIDEO_GAME",
        },
      });
      const foreign = await prisma.storyFact.create({
        data: {
          projectId: other.id,
          name: "Secret plan",
          nameKey: "secret plan",
          exportKey: "secret plan",
        },
      });

      const res = await changeLines([
        {
          id: HELLO,
          conditions: [{ factId: foreign.id, operator: "EQUALS", value: true }],
        },
      ]).expect(400);
      await world
        .call("patch", `/story-facts/${foreign.id}`, { name: "Mine" })
        .expect(404);
      await world.call("delete", `/story-facts/${foreign.id}`).expect(404);

      expect(res.text).not.toContain("Secret plan");
    });
  });

  describe("whose words another fact could be read from", () => {
    it.each<[string, object[], object, string]>([
      [
        "a yes/no fact named like a condition on a number",
        [{ name: "Approval", type: "NUMBER" }],
        { name: "Approval is at least 5" },
        '"Approval is at least 5" reads the same as a condition or outcome on the number "Approval". Choose another name.',
      ],
      [
        "a yes/no fact named like an outcome of a text, whatever its case",
        [{ name: "Faction", type: "TEXT" }],
        { name: 'faction becomes "guild"' },
        '"faction becomes "guild"" reads the same as a condition or outcome on the text "Faction". Choose another name.',
      ],
      [
        "a number whose conditions a yes/no fact is named like",
        [{ name: "Approval is at least 5" }],
        { name: "Approval", type: "NUMBER" },
        'The yes/no fact "Approval is at least 5" reads the same as a condition or outcome on a number called "Approval". Rename that fact first.',
      ],
      [
        "a text whose conditions another text's can read like",
        [{ name: "Faction", type: "TEXT" }],
        { name: 'Faction is "x', type: "TEXT" },
        'Conditions on "Faction is "x" would read the same as conditions on the text "Faction". Choose another name.',
      ],
    ])("is refused: %s", async (_case, existing, wanted, message) => {
      for (const { name, ...rest } of existing as { name: string }[]) {
        await create(name, rest);
      }
      const other = await create("Something else", {
        type: (wanted as { type?: string }).type,
      });

      const made = await world.call("post", "/story-facts", wanted);
      const renamed = await world.call("patch", `/story-facts/${other.id}`, {
        name: (wanted as { name: string }).name,
      });

      expect([made.status, made.body.message]).toEqual([409, message]);
      expect([renamed.status, renamed.body.message]).toEqual([409, message]);
    });

    it("isn't made from words either", async () => {
      await create("Approval", { type: "NUMBER" });

      const res = await changeLines([
        { id: HELLO, onlyIf: ["Approval becomes 5"] },
      ]).expect(409);

      expect(res.body.message).toContain("Approval becomes 5");
      expect(await facts()).toHaveLength(1);
    });

    it("keeps a number condition through an unchanged list", async () => {
      const approval = await create("Approval", { type: "NUMBER" });
      const uses = [{ factId: approval.id, operator: "AT_LEAST", value: 5 }];
      await changeLines([{ id: HELLO, conditions: uses }]).expect(200);
      const { onlyIf, conditions } = (await talk()).lines[0]!;

      await changeLines([{ id: HELLO, onlyIf }]).expect(200);

      expect((await talk()).lines[0]!.conditions).toEqual(conditions);
    });

    it("can't come back by undoing its rename or its delete", async () => {
      const renamed = await create("Approval is 5");
      const rename = await world
        .call("patch", `/story-facts/${renamed.id}`, { name: "Approves" })
        .expect(200);
      const deleted = await create("Approval is 6");
      const remove = await world
        .call("delete", `/story-facts/${deleted.id}`)
        .expect(204);
      await create("Approval", { type: "NUMBER" });

      for (const change of [rename, remove]) {
        const res = await world.undo(change).expect(409);
        expect(res.body.message).toMatch(
          /^This change can't be undone: .*Rename "Approval" on the Story facts page first\.$/,
        );
      }
      expect((await facts()).map((fact) => fact.name)).toEqual([
        "Approval",
        "Approves",
      ]);
    });
  });

  describe("words the previous release can save", () => {
    it("puts additions to a fact together, and drops what a new value replaces", async () => {
      const approval = await create("Approval", { type: "NUMBER" });
      const gold = await create("Gold", { type: "NUMBER" });
      const change = (factId: string, operator: string, value: number) => ({
        factId,
        operator,
        value,
      });

      await changeLines([
        {
          id: HELLO,
          outcomes: [
            change(gold.id, "ADD", 5),
            change(gold.id, "SET", 1),
            change(approval.id, "ADD", 2),
            change(gold.id, "SUBTRACT", 3),
            change(approval.id, "SUBTRACT", 1),
            change(approval.id, "ADD", 2),
          ],
        },
      ]).expect(200);

      expect((await talk()).lines[0]!.makesTrue).toEqual([
        "Gold becomes 1",
        "Approval goes up by 3",
        "Gold goes down by 3",
      ]);
    });

    it("refuses a name and value of more than 200 characters together, also by a rename", async () => {
      const faction = await create("Faction", { type: "TEXT" });
      const condition = (value: string) => ({
        id: HELLO,
        conditions: [{ factId: faction.id, operator: "EQUALS", value }],
      });

      const long = await changeLines([condition("x".repeat(190))]).expect(400);
      await changeLines([condition("x".repeat(180))]).expect(200);
      const rename = await world
        .call("patch", `/story-facts/${faction.id}`, {
          name: "The faction they joined",
        })
        .expect(400);

      for (const res of [long, rename]) {
        expect(res.body.message).toMatch(
          /^In the line "Hello\." of the conversation "Talk", .* at most 200 characters with its fact's name and value\./,
        );
      }
      expect((await facts())[0]!.name).toBe("Faction");
    });

    it("refuses two conditions that differ only in capital letters", async () => {
      const faction = await create("Faction", { type: "TEXT" });

      const res = await changeLines([
        {
          id: HELLO,
          conditions: ["Guild", "guild"].map((value) => ({
            factId: faction.id,
            operator: "NOT_EQUALS",
            value,
          })),
        },
      ]).expect(400);

      expect(res.body.message).toBe(
        'In the line "Hello." of the conversation "Talk", "Faction is not "Guild"" and "Faction is not "guild"" differ only in capital letters. Keep one of them there.',
      );
    });

    it("names the card or path of a quest where a merge would leave such a pair", async () => {
      const guild = await create("Guild", { type: "TEXT" });
      const faction = await create("Faction", { type: "TEXT" });
      const pair = (operator: string) =>
        [guild, faction].map(({ id }, i) => ({
          factId: id,
          operator,
          value: ["Smiths", "smiths"][i],
        }));
      await changeFlow({
        paths: [{ id: TRADE, conditions: pair("NOT_EQUALS") }],
      }).expect(200);

      const res = await world
        .call("post", `/story-facts/${guild.id}/merge`, {
          intoFactId: faction.id,
        })
        .expect(400);

      expect(res.body.message).toBe(
        'In the path "Trade" of the quest "Relay", "Faction is not "Smiths"" and "Faction is not "smiths"" differ only in capital letters. Keep one of them there.',
      );
    });
  });

  it("lists every place that checks or changes each fact", async () => {
    const approval = await create("Approval", { type: "NUMBER" });
    await changeFlow({
      nodes: [{ id: ARRIVE, makesTrue: ["Approval becomes 3"] }],
      paths: [{ id: TRADE, onlyIf: ["Approval is at least 5"] }],
    }).expect(200);
    await changeLines([
      { id: HELLO, makesTrue: ["Approval goes up by 2"] },
    ]).expect(200);

    const { id } = await quest();
    const conversation = await talk();
    const inQuest = { kind: "quest", id, name: "Relay", slug: "relay" };
    expect(await facts()).toEqual([
      {
        id: approval.id,
        name: "Approval",
        type: "NUMBER",
        startValue: 0,
        description: null,
        updatedAt: expect.any(String),
        checkedBy: [
          {
            ...inQuest,
            part: { id: TRADE, text: "Trade" },
            operator: "AT_LEAST",
            value: 5,
          },
        ],
        changedBy: [
          {
            ...inQuest,
            part: { id: ARRIVE, text: "Arrive" },
            operator: "SET",
            value: 3,
          },
          {
            kind: "conversation",
            id: conversation.id,
            name: "Talk",
            slug: "talk",
            part: { id: HELLO, text: "Hello." },
            operator: "ADD",
            value: 2,
          },
        ],
      },
    ]);
  });

  describe("renaming a fact", () => {
    it("changes its name everywhere it is used, keeps its id, and can be undone", async () => {
      const key = await create("Has the key");
      await changeFlow({
        paths: [{ id: TRADE, onlyIf: ["Has the key"] }],
      }).expect(200);

      const renamed = await world
        .call("patch", `/story-facts/${key.id}`, { name: "Has the vault key" })
        .expect(200);

      expect(renamed.body.id).toBe(key.id);
      expect(await option(TRADE)).toMatchObject({
        conditions: [holds("Has the vault key")],
        onlyIf: ["Has the vault key"],
      });

      await world.undo(renamed).expect(200);

      expect(await option(TRADE)).toMatchObject({
        conditions: [holds("Has the key")],
        onlyIf: ["Has the key"],
      });
      const [stored] = await prisma.questPath.findMany({
        where: { id: TRADE },
      });
      expect(stored!.onlyIf).toEqual(["Has the key"]);
    });

    it("sends what uses the fact in the next backup of changes", async () => {
      const key = await create("Has the key");
      await changeFlow({
        paths: [{ id: TRADE, onlyIf: ["Has the key"] }],
      }).expect(200);
      const full = await world.call("get", "/export").expect(200);

      await world
        .call("patch", `/story-facts/${key.id}`, { name: "Has the vault key" })
        .expect(200);

      const changes = await world
        .call("get", `/export?since=${encodeURIComponent(full.body.cursor)}`)
        .expect(200);
      expect(changes.body).toMatchObject({
        storyFacts: [{ id: key.id, name: "Has the vault key" }],
        storyFactUses: [
          { factId: key.id, pathId: TRADE, operator: "EQUALS", value: "true" },
        ],
        quests: [{ slug: "relay" }],
        conversations: [],
      });
      expect(
        changes.body.quests[0].paths.find(
          (path: { id: string }) => path.id === TRADE,
        ).onlyIf,
      ).toEqual(["Has the vault key"]);
    });

    it("lets a new fact have the old name, with another id in the game data export", async () => {
      const key = await create("Has the key");
      await world
        .call("patch", `/story-facts/${key.id}`, { name: "Has the vault key" })
        .expect(200);

      const next = await create("Has the key");

      const keys = await prisma.storyFact.findMany({
        select: { id: true, exportKey: true },
      });
      const exportKeyOf = new Map(keys.map((row) => [row.id, row.exportKey]));
      expect(exportKeyOf.get(key.id)).toBe("has the key");
      expect(exportKeyOf.get(next.id)).toMatch(/^has the key [0-9a-f]{8}$/);
    });

    it("refuses another fact's name", async () => {
      await create("Approval", { type: "NUMBER" });
      const key = await create("Has the key");

      await world
        .call("patch", `/story-facts/${key.id}`, { name: "approval" })
        .expect(409);

      expect((await facts()).map((fact) => fact.name)).toEqual([
        "Approval",
        "Has the key",
      ]);
    });
  });

  describe("merging facts", () => {
    async function twoKeys() {
      const kept = await create("Has the key");
      const other = await create("Owns the key");
      await changeFlow({
        nodes: [{ id: ARRIVE, makesTrue: ["Owns the key", "Has the key"] }],
        paths: [
          { id: TRADE, onlyIf: ["Has the key", "Owns the key"] },
          { id: FIGHT, onlyIf: ["Owns the key: no"] },
        ],
      }).expect(200);
      await changeLines([{ id: HELLO, onlyIf: ["Owns the key"] }]).expect(200);
      const merge = () =>
        world.call("post", `/story-facts/${other.id}/merge`, {
          intoFactId: kept.id,
        });
      return { kept, other, merge };
    }

    it("moves every use to the kept fact, without repeating a condition", async () => {
      const { kept, merge } = await twoKeys();

      const res = await merge().expect(200);

      expect(res.body.id).toBe(kept.id);
      expect((await facts()).map((fact) => fact.id)).toEqual([kept.id]);
      expect((await card(ARRIVE)).outcomes).toEqual([makes("Has the key")]);
      expect((await option(TRADE)).conditions).toEqual([holds("Has the key")]);
      expect((await option(FIGHT)).onlyIf).toEqual(["Has the key: no"]);
      expect((await talk()).lines[0]!.onlyIf).toEqual(["Has the key"]);
      const stored = await prisma.storyFact.findUniqueOrThrow({
        where: { id: kept.id },
      });
      expect(stored.mergedExportKeys).toEqual(["owns the key"]);
    });

    it("puts both facts and all their uses back when it is undone", async () => {
      const { merge } = await twoKeys();
      // toEqual ignores a property that is undefined.
      const updatedAt = undefined;
      const read = async () => ({
        quest: { ...(await quest()), updatedAt },
        talk: { ...(await talk()), updatedAt },
        facts: (await facts()).map((fact) => ({ ...fact, updatedAt })),
      });
      const before = await read();
      const merged = await merge().expect(200);

      await world.undo(merged).expect(200);

      expect(await read()).toEqual(before);
    });

    it("undoes the whole merge from any of its entries", async () => {
      const { kept, other, merge } = await twoKeys();
      const before = await option(TRADE);
      await merge().expect(200);
      for (const [operation, targetModel] of [
        ["DELETE", "StoryFact"],
        ["UPDATE", "Quest"],
      ] as const) {
        const entry = await prisma.ledgerEntry.findFirstOrThrow({
          where: { operation, targetModel, operationId: { not: null } },
          orderBy: { sequence: "desc" },
        });

        await world.call("post", `/history/${entry.id}/undo`).expect(200);

        expect((await facts()).map((fact) => fact.id).sort()).toEqual(
          [kept.id, other.id].sort(),
        );
        expect(await option(TRADE)).toEqual(before);
        const { mergedExportKeys } = await prisma.storyFact.findUniqueOrThrow({
          where: { id: kept.id },
        });
        expect(mergedExportKeys).toEqual([]);
        await merge().expect(200);
      }
    });

    it("refuses facts of different types", async () => {
      const key = await create("Has the key");
      const approval = await create("Approval", { type: "NUMBER" });

      const res = await world
        .call("post", `/story-facts/${key.id}/merge`, {
          intoFactId: approval.id,
        })
        .expect(400);

      expect(res.body.message).toBe(
        '"Has the key" and "Approval" have different types, so they can\'t be merged.',
      );
    });
  });

  describe("deleting a fact", () => {
    it("is refused with the places that use it", async () => {
      const key = await create("Has the key");
      await changeFlow({
        paths: [{ id: TRADE, onlyIf: ["Has the key"] }],
      }).expect(200);
      await changeLines([{ id: HELLO, makesTrue: ["Has the key"] }]).expect(
        200,
      );

      const res = await world
        .call("delete", `/story-facts/${key.id}`)
        .expect(409);

      expect(res.body.message).toBe(
        '"Has the key" is used by the quest "Relay" and the conversation "Talk". Remove it there first, or merge it into another fact.',
      );
      expect(await facts()).toHaveLength(1);
    });

    it("brings an unused fact back with the same id when it is undone", async () => {
      const gold = await create("Gold", { type: "NUMBER", startValue: 5 });
      const deleted = await world
        .call("delete", `/story-facts/${gold.id}`)
        .expect(204);
      expect(await facts()).toEqual([]);

      await world.undo(deleted).expect(200);

      expect(await facts()).toMatchObject([
        { id: gold.id, name: "Gold", type: "NUMBER", startValue: 5 },
      ]);
    });

    it("never leaves a condition without its fact when both happen at once", async () => {
      for (let round = 0; round < 5; round++) {
        const key = await create(`Key ${round}`);
        const [saved, deleted] = await Promise.all([
          changeLines([
            {
              id: HELLO,
              conditions: [{ factId: key.id, operator: "EQUALS", value: true }],
            },
          ]),
          world.call("delete", `/story-facts/${key.id}`),
        ]);

        expect([
          [200, 409],
          [400, 204],
        ]).toContainEqual([saved.status, deleted.status]);
      }
    });
  });

  describe("deleting the world", () => {
    it("deletes facts that a card, an option, and a line use", async () => {
      await changeFlow({
        nodes: [{ id: ARRIVE, makesTrue: ["Has the key"] }],
        paths: [{ id: TRADE, onlyIf: ["Has the key"] }],
      }).expect(200);
      await changeLines([{ id: HELLO, onlyIf: ["Has the key"] }]).expect(200);
      expect(await prisma.storyFactUse.count()).toBe(3);

      await world.call("delete", "").expect(204);

      expect(await prisma.storyFact.count()).toBe(0);
      expect(await prisma.storyFactUse.count()).toBe(0);
    });

    it("deletes a conversation that a card shows, also in a restored database", async () => {
      const { id: conversationId } = await talk();
      await changeFlow({
        nodes: [
          {
            id: clientId("cardtalk"),
            kind: "CONVERSATION",
            conversationId,
            y: 400,
          },
        ],
      }).expect(200);
      // A restore can create the keys in another order, and the database
      // deletes quests and conversations in the order of their keys.
      await prisma.$executeRaw`ALTER TABLE quests DROP CONSTRAINT "quests_projectId_fkey"`;
      await prisma.$executeRaw`
        ALTER TABLE quests ADD CONSTRAINT "quests_projectId_fkey"
        FOREIGN KEY ("projectId") REFERENCES projects(id)
        ON DELETE CASCADE ON UPDATE CASCADE`;

      await world.call("delete", "").expect(204);

      expect(await prisma.conversation.count()).toBe(0);
      expect(await prisma.questNode.count()).toBe(0);
    });
  });

  describe("saving at the same moment", () => {
    /** Runs the requests together, and gives how often one had to start over. */
    async function together(requests: (() => Test)[]): Promise<number> {
      const warn = vi.spyOn(Logger.prototype, "warn");
      try {
        const results = await Promise.all(requests.map((request) => request()));
        expect(results.map((res) => [res.status, res.text])).toEqual(
          results.map((res) => [200, res.text]),
        );
        return warn.mock.calls.filter(([message]) =>
          String(message).startsWith("Transaction rolled back"),
        ).length;
      } finally {
        warn.mockRestore();
      }
    }
    const saves = ["talk", "gate", "road", "camp"];
    beforeEach(async () => {
      for (const slug of saves.slice(1)) {
        await world.call("post", "/conversations", { name: slug }).expect(201);
      }
    });
    const save = (slug: string, uses: object) => () =>
      world.call("patch", `/conversations/${slug}/lines`, {
        lines: [
          {
            id: slug === "talk" ? HELLO : clientId(`line${slug}`),
            kind: "LINE",
            text: "Hello.",
            ...uses,
          },
        ],
      });

    it("lets several say for the first time that a fact is no, and make new ones", async () => {
      let restarts = 0;
      for (let round = 0; round < 8; round++) {
        const key = await create(`Key ${round}`);
        restarts += await together(
          saves.map((slug, i) =>
            save(slug, {
              conditions: [
                { factId: key.id, operator: "EQUALS", value: false },
              ],
              makesTrue: [`Door ${round} ${i % 2}`],
            }),
          ),
        );
      }
      expect(restarts).toBe(0);
    });

    it("writes a new name into what is being saved", async () => {
      const key = await create("Key");
      await Promise.all(
        saves.map((slug) => save(slug, { onlyIf: ["Key: no"] })().expect(200)),
      );
      let restarts = 0;
      for (let round = 0; round < 8; round++) {
        restarts += await together([
          ...saves.map((slug) =>
            save(slug, {
              conditions: [
                { factId: key.id, operator: "EQUALS", value: round % 2 === 0 },
              ],
              outcomes: [{ factId: key.id, operator: "SET", value: false }],
            }),
          ),
          () =>
            world.call("patch", `/story-facts/${key.id}`, {
              name: `Key ${round}`,
            }),
        ]);
        for (const slug of saves) {
          const res = await world.call("get", `/conversations/${slug}`);
          expect((res.body as Conversation).lines[0]!.makesTrue).toEqual([
            `Key ${round}: no`,
          ]);
        }
      }
      expect(restarts).toBe(0);
    });
  });

  describe("undoing a change of a conversation", () => {
    it("puts back its number conditions", async () => {
      await create("Approval", { type: "NUMBER" });
      await changeLines([
        { id: HELLO, onlyIf: ["Approval is at least 5"] },
      ]).expect(200);
      const before = (await talk()).lines;
      const changed = await changeLines([
        { id: HELLO, onlyIf: ["Approval is at least 6"] },
      ]).expect(200);

      await world.undo(changed).expect(200);

      expect((await talk()).lines).toEqual(before);
    });

    it("uses the new name of a fact that was renamed since", async () => {
      const key = await create("Has the key");
      await changeLines([{ id: HELLO, onlyIf: ["Has the key"] }]).expect(200);
      const emptied = await changeLines([{ id: HELLO, onlyIf: [] }]).expect(
        200,
      );
      await world
        .call("patch", `/story-facts/${key.id}`, { name: "Has the vault key" })
        .expect(200);

      await world.undo(emptied).expect(200);

      const [line] = (await talk()).lines;
      expect(line!.conditions).toEqual([holds("Has the vault key")]);
      expect(line!.onlyIf).toEqual(["Has the vault key"]);
    });
  });

  describe("who may use story facts", () => {
    it("lets a co-author write them", async () => {
      const author = await world.join("AUTHOR", "Ada");

      await world
        .as(author, "post", "/story-facts", { name: "Has the key" })
        .expect(201);
    });

    it("answers a player the same whether or not a fact exists", async () => {
      const key = await create("Has the key");
      const player = await world.join("PLAYER", "Tess");

      for (const [method, path] of [
        ["get", "/story-facts"],
        ["post", "/story-facts"],
        ["get", "/story-check"],
        ["patch", `/story-facts/${key.id}`],
        ["post", `/story-facts/${key.id}/merge`],
        ["delete", `/story-facts/${key.id}`],
      ] as const) {
        const body = { name: "Has the key", intoFactId: key.id };
        const res = await world.as(player, method, path, body).expect(403);
        expect(res.text).not.toContain("Has the key");
      }
      expect(await prisma.storyFact.count()).toBe(1);
    });

    it("shows a player no history of a fact", async () => {
      const key = await create("Has the key");
      const player = await world.join("PLAYER", "Tess");

      for (const path of ["/history", `/history?targetId=${key.id}`]) {
        const res = await world.as(player, "get", path);
        expect(res.text).not.toContain("Has the key");
        expect(res.text).not.toContain(key.id);
      }
    });

    it("refuses to write facts in a Story world and hides them while quests are off", async () => {
      const key = await create("Has the key");
      await prisma.project.update({
        where: { id: world.projectId },
        data: { kind: "STORY" },
      });
      await world.call("post", "/story-facts", { name: "New" }).expect(400);
      await world
        .call("patch", `/story-facts/${key.id}`, { name: "New" })
        .expect(400);
      await world.call("delete", `/story-facts/${key.id}`).expect(400);

      process.env.QUESTS_ENABLED = "false";
      try {
        await world.call("get", "/story-facts").expect(404);
        await world.call("get", "/story-check").expect(404);
      } finally {
        process.env.QUESTS_ENABLED = "true";
      }
    });
  });
});
