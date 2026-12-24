import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { StoryCheckResult } from "@loreum/types";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { clientId, questWorld, type QuestWorld } from "../test/quest-world";

const ARRIVE = clientId("cardarrive");
const TALK = clientId("cardtalk");
const DONE = clientId("carddone");
const ON = clientId("pathon");
const SWORN = clientId("pathsworn");
const HELLO = clientId("linehello");
const OATH = clientId("lineoath");
const LEAVE = clientId("lineleave");
const ENDS = clientId("lineends");

/** The rules are tested in packages/references/src/story-check.test.ts. */
describe("Checking a world's story (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;

  beforeAll(async () => {
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    delete process.env.QUESTS_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module, "VIDEO_GAME");
  });

  const check = async (): Promise<StoryCheckResult> =>
    (await world.call("get", "/story-check").expect(200)).body;

  /**
   * A step, then a conversation whose ending leads to the quest's. A reply
   * needs more approval than the step gives.
   */
  async function writeStory(needed: number) {
    await world
      .call("post", "/story-facts", { name: "Approval", type: "NUMBER" })
      .expect(201);
    const talk = await world
      .call("post", "/conversations", { name: "Talk" })
      .expect(201);
    await world
      .call("patch", "/conversations/talk/lines", {
        lines: [
          { id: HELLO, kind: "LINE", text: "Will you swear?" },
          {
            id: OATH,
            kind: "REPLY",
            parentId: HELLO,
            text: "I swear.",
            onlyIf: [`Approval is at least ${needed}`],
          },
          { id: LEAVE, kind: "REPLY", parentId: HELLO, text: "Never." },
          { id: ENDS, kind: "ENDING", parentId: LEAVE, text: "Leaves" },
        ],
      })
      .expect(200);
    await world.call("post", "/quests", { name: "Relay" }).expect(201);
    await world
      .call("patch", "/quests/relay/flow", {
        nodes: [
          {
            id: ARRIVE,
            kind: "STEP",
            title: "Arrive",
            makesTrue: ["Approval becomes 2"],
          },
          {
            id: TALK,
            kind: "CONVERSATION",
            conversationId: talk.body.id,
            y: 200,
          },
          { id: DONE, kind: "ENDING", title: "Done", y: 400 },
        ],
        paths: [
          { id: ON, fromNodeId: ARRIVE, toNodeId: TALK },
          {
            id: SWORN,
            fromNodeId: TALK,
            toNodeId: DONE,
            endingLineId: ENDS,
          },
        ],
      })
      .expect(200);
    return talk.body.id as string;
  }

  it("links a condition that can never be true to its line", async () => {
    const id = await writeStory(5);

    const result = await check();

    expect(result).toMatchObject({
      questCount: 1,
      conversationCount: 1,
      cutShort: null,
    });
    expect(result.problems).toContainEqual({
      kind: "never-true",
      certain: true,
      message: expect.stringContaining("Approval is at least 5"),
      place: {
        kind: "conversation",
        id,
        name: "Talk",
        slug: "talk",
        lineId: OATH,
      },
    });
  });

  it("finds nothing wrong with a condition that play can meet", async () => {
    await writeStory(2);

    const { problems } = await check();

    expect(problems.filter((problem) => problem.kind === "never-true")).toEqual(
      [],
    );
  });

  it("changes nothing in the world", async () => {
    await writeStory(5);
    const state = async () => [
      await prisma.ledgerEntry.count(),
      await prisma.quest.findMany(),
      await prisma.conversation.findMany(),
      await prisma.storyFact.findMany(),
    ];
    const before = await state();

    await check();

    expect(await state()).toEqual(before);
  });

  it("has nothing to say about a world without quests", async () => {
    expect(await check()).toEqual({
      problems: [],
      questCount: 0,
      conversationCount: 0,
      cutShort: null,
    });
  });
});
