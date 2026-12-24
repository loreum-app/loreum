import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  clientId,
  holds,
  makes,
  questWorld,
  type QuestWorld,
} from "../test/quest-world";

const HELLO = clientId("linehello");
const STAY = clientId("linestay");
const LEAVE = clientId("lineleave");
const AGAIN = clientId("lineagain");
const GONE = clientId("linegone");
const WARNING = clientId("linewarning");

describe("Conversations (integration)", () => {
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

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
    await world
      .call("post", "/conversations", {
        name: "Meeting the keeper",
        notes: "Keep it short.",
      })
      .expect(201);
  });

  const changeLines = (change: object) =>
    world.call("patch", "/conversations/meeting-the-keeper/lines", change);

  /** Two first lines; the second has a reply that loops and one that ends it. */
  async function writeLines() {
    const keeper = await world.entity("CHARACTER", "The Keeper");
    const res = await changeLines({
      lines: [
        {
          id: WARNING,
          kind: "LINE",
          text: "You again?",
          onlyIf: ["Met the keeper"],
        },
        {
          id: HELLO,
          kind: "LINE",
          text: "Who are you?",
          speakerId: keeper.id,
          direction: "lowering their voice",
        },
        { id: STAY, kind: "REPLY", parentId: HELLO, text: "Ask me again." },
        { id: LEAVE, kind: "REPLY", parentId: HELLO, text: "Nobody." },
        { id: AGAIN, kind: "JUMP", parentId: STAY, goesToId: HELLO },
        {
          id: GONE,
          kind: "ENDING",
          parentId: LEAVE,
          text: "Leaves",
          makesTrue: ["Met the keeper"],
        },
      ],
    }).expect(200);
    return { keeper, res };
  }

  it("returns lines with parents before children and siblings in order", async () => {
    const { keeper, res } = await writeLines();

    const line = {
      parentId: null,
      sortOrder: 0,
      speaker: null,
      direction: null,
      conditions: [],
      outcomes: [],
      onlyIf: [],
      makesTrue: [],
      goesToId: null,
      difficulty: null,
      outcome: null,
    };
    const speaker = {
      id: keeper.id,
      name: "The Keeper",
      slug: "the-keeper",
      imageUrl: null,
      imageCrop: null,
    };
    expect(res.body).toEqual({
      id: expect.any(String),
      name: "Meeting the keeper",
      slug: "meeting-the-keeper",
      notes: "Keep it short.",
      speakers: [speaker],
      lineCount: 6,
      quests: [],
      updatedAt: expect.any(String),
      lines: [
        {
          ...line,
          id: WARNING,
          kind: "LINE",
          text: "You again?",
          conditions: [holds("Met the keeper")],
          onlyIf: ["Met the keeper"],
        },
        {
          ...line,
          id: HELLO,
          kind: "LINE",
          sortOrder: 1,
          text: "Who are you?",
          speaker,
          direction: "lowering their voice",
        },
        {
          ...line,
          id: STAY,
          kind: "REPLY",
          parentId: HELLO,
          text: "Ask me again.",
        },
        {
          ...line,
          id: AGAIN,
          kind: "JUMP",
          parentId: STAY,
          text: "",
          goesToId: HELLO,
        },
        {
          ...line,
          id: LEAVE,
          kind: "REPLY",
          parentId: HELLO,
          sortOrder: 1,
          text: "Nobody.",
        },
        {
          ...line,
          id: GONE,
          kind: "ENDING",
          parentId: LEAVE,
          text: "Leaves",
          outcomes: [makes("Met the keeper")],
          makesTrue: ["Met the keeper"],
        },
      ],
    });
  });

  it("lists each conversation once with every quest that uses it", async () => {
    const conversation = await world
      .call("get", "/conversations/meeting-the-keeper")
      .expect(200);
    const quest = await world
      .call("post", "/quests", { name: "Relay" })
      .expect(201);
    await world
      .call("patch", "/quests/relay/flow", {
        nodes: ["cardfirst", "cardsecond"].map((name) => ({
          id: clientId(name),
          kind: "CONVERSATION",
          conversationId: conversation.body.id,
        })),
      })
      .expect(200);

    const res = await world.call("get", "/conversations").expect(200);

    expect(res.body).toEqual([
      {
        id: conversation.body.id,
        name: "Meeting the keeper",
        slug: "meeting-the-keeper",
        speakers: [],
        lineCount: 0,
        quests: [{ id: quest.body.id, name: "Relay", slug: "relay" }],
        updatedAt: expect.any(String),
      },
    ]);
  });

  it("changes a conversation's name and notes", async () => {
    const res = await world
      .call("patch", "/conversations/meeting-the-keeper", {
        name: "The lamp",
        notes: null,
      })
      .expect(200);

    expect(res.body).toMatchObject({
      name: "The lamp",
      slug: "the-lamp",
      notes: null,
    });
  });

  it("writes no history entry when a request changes neither name nor notes", async () => {
    const entries = await prisma.ledgerEntry.count();

    const res = await world
      .call("patch", "/conversations/meeting-the-keeper", {
        name: "Meeting the keeper",
        notes: "Keep it short. ",
      })
      .expect(200);

    expect(res.headers).not.toHaveProperty("loreum-history-entry");
    expect(await prisma.ledgerEntry.count()).toBe(entries);
  });

  it("deletes a conversation that no quest uses, with its lines", async () => {
    await writeLines();

    await world.call("delete", "/conversations/meeting-the-keeper").expect(204);

    expect(await prisma.conversation.count()).toBe(0);
    expect(await prisma.conversationLine.count()).toBe(0);
  });

  it("moves a line under another and keeps what follows it", async () => {
    await writeLines();

    const res = await changeLines({
      lines: [{ id: HELLO, parentId: WARNING }],
    }).expect(200);

    expect(
      (res.body.lines as { id: string; parentId: string | null }[]).map(
        ({ id, parentId }) => [id, parentId],
      ),
    ).toEqual([
      [WARNING, null],
      [HELLO, WARNING],
      [STAY, HELLO],
      [AGAIN, STAY],
      [LEAVE, HELLO],
      [GONE, LEAVE],
    ]);
  });

  it("keeps a check's branches and a section's lines, and restores them when a deletion is undone", async () => {
    const [ROLL, TRUTH, LIE, BELL, CALLED] = [
      "lineroll",
      "linetruth",
      "linelie",
      "linebell",
      "linecalled",
    ].map(clientId);
    await writeLines();
    await changeLines({ deleteLineIds: [AGAIN] }).expect(200);
    const written = await changeLines({
      lines: [
        { id: BELL, kind: "SECTION", text: "The bell" },
        { id: CALLED, kind: "LINE", parentId: BELL, text: "It called." },
        {
          id: ROLL,
          kind: "CHECK",
          parentId: STAY,
          text: "Charisma",
          difficulty: "13",
        },
        {
          id: TRUTH,
          kind: "JUMP",
          parentId: ROLL,
          outcome: "PASS",
          goesToId: BELL,
        },
        {
          id: LIE,
          kind: "LINE",
          parentId: ROLL,
          outcome: "FAIL",
          text: "No idea.",
        },
      ],
    }).expect(200);

    expect(
      (written.body.lines as Record<string, unknown>[])
        .filter((line) =>
          [ROLL, TRUTH, LIE, BELL, CALLED].includes(line.id as string),
        )
        .map(({ id, kind, parentId, text, difficulty, outcome, goesToId }) => ({
          id,
          kind,
          parentId,
          text,
          difficulty,
          outcome,
          goesToId,
        })),
    ).toEqual([
      {
        id: ROLL,
        kind: "CHECK",
        parentId: STAY,
        text: "Charisma",
        difficulty: "13",
        outcome: null,
        goesToId: null,
      },
      {
        id: TRUTH,
        kind: "JUMP",
        parentId: ROLL,
        text: "",
        difficulty: null,
        outcome: "PASS",
        goesToId: BELL,
      },
      {
        id: LIE,
        kind: "LINE",
        parentId: ROLL,
        text: "No idea.",
        difficulty: null,
        outcome: "FAIL",
        goesToId: null,
      },
      {
        id: BELL,
        kind: "SECTION",
        parentId: null,
        text: "The bell",
        difficulty: null,
        outcome: null,
        goesToId: null,
      },
      {
        id: CALLED,
        kind: "LINE",
        parentId: BELL,
        text: "It called.",
        difficulty: null,
        outcome: null,
        goesToId: null,
      },
    ]);

    const deleted = await changeLines({ deleteLineIds: [ROLL, BELL] }).expect(
      200,
    );
    await world.undo(deleted).expect(200);
    const restored = await world
      .call("get", "/conversations/meeting-the-keeper")
      .expect(200);
    expect(restored.body.lines).toEqual(written.body.lines);
  });

  it("lets a record of a type marked as characters speak", async () => {
    const type = await world
      .call("post", "/entity-types", { name: "Droids", actsAsCharacter: true })
      .expect(201);
    const droid = await world.entity("ITEM", "K-7", {
      item: { itemTypeId: type.body.id },
    });

    const res = await changeLines({
      lines: [{ id: HELLO, kind: "LINE", speakerId: droid.id }],
    }).expect(200);

    expect(res.body.lines[0].speaker.name).toBe("K-7");
  });

  it("keeps a droid who speaks, but takes no other, once droids stop being characters", async () => {
    const type = await world
      .call("post", "/entity-types", { name: "Droids", actsAsCharacter: true })
      .expect(201);
    const item = { itemTypeId: type.body.id };
    const droid = await world.entity("ITEM", "K-7", { item });
    const other = await world.entity("ITEM", "R-1", { item });
    const say = (text: string, speakerId: string) =>
      changeLines({ lines: [{ id: HELLO, kind: "LINE", text, speakerId }] });
    await say("Halt.", droid.id).expect(200);
    await world
      .call("patch", "/entity-types/droids", { actsAsCharacter: false })
      .expect(200);

    const kept = await say("Stop.", droid.id).expect(200);
    const refused = await say("Stop.", other.id).expect(400);

    expect(kept.body.lines[0]).toMatchObject({
      text: "Stop.",
      speaker: { name: "K-7" },
    });
    expect(refused.body.message).toBe(
      `speakerId "${other.id}" is not a character in this world.`,
    );
  });

  it("refuses a speaker who is not a character, and saves nothing", async () => {
    const harbor = await world.entity("LOCATION", "Harbor");

    const res = await changeLines({
      lines: [{ id: HELLO, kind: "LINE", speakerId: harbor.id }],
    }).expect(400);

    expect(res.body.message).toBe(
      `speakerId "${harbor.id}" is not a character in this world.`,
    );
    expect(await prisma.conversationLine.count()).toBe(0);
  });

  it("refuses a line id that another conversation uses", async () => {
    await writeLines();
    await world.call("post", "/conversations", { name: "Other" }).expect(201);

    const res = await world
      .call("patch", "/conversations/other/lines", {
        lines: [{ id: HELLO, kind: "LINE" }],
      })
      .expect(409);

    expect(res.body.message).toBe(
      `The id "${HELLO}" is already used by a line in another record. Use a new id.`,
    );
  });
});
