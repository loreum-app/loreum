import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { STORY_CHECK_LIMITS } from "@loreum/references";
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

  it("quotes the start of a line, however long it is", async () => {
    await writeStory(2);
    await world
      .call("patch", "/conversations/talk/lines", {
        lines: [
          { id: OATH, text: `\n  By the river ${"I swear ".repeat(400)}` },
        ],
      })
      .expect(200);

    const { problems } = await check();

    expect(problems.map(({ message }) => message)).toContainEqual(
      expect.stringContaining('"By the river I swear I swear'),
    );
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

  it("checks all of a world with tens of thousands of lines", async () => {
    await writeStory(5);
    const { projectId } = world;
    await prisma.$executeRaw`
      INSERT INTO "conversations" ("id", "projectId", "name", "slug", "updatedAt")
      SELECT 'long' || c, ${projectId}, 'Long ' || c, 'long-' || c, now()
      FROM generate_series(1, 40) c`;
    await prisma.$executeRaw`
      INSERT INTO "conversation_lines"
        ("id", "projectId", "conversationId", "parentId", "kind", "text", "sortOrder")
      SELECT 'long' || c || 'line' || l, ${projectId}, 'long' || c,
        CASE WHEN l > 1 THEN 'long' || c || 'line' || l - 1 END, 'LINE', 'And so on.', 0
      FROM generate_series(1, 40) c, generate_series(1, 1000) l`;

    const { cutShort, conversationCount, problems } = await check();

    expect({ cutShort, conversationCount }).toEqual({
      cutShort: null,
      conversationCount: 41,
    });
    // Each of them stops at its last line.
    const stops = problems.flatMap(({ place }) =>
      place?.kind === "conversation" && place.slug.startsWith("long-")
        ? [place.lineId]
        : [],
    );
    expect(stops.sort()).toEqual(
      Array.from({ length: 40 }, (_, n) => `long${n + 1}line1000`).sort(),
    );
  }, 60_000);

  it("leaves out what has more conditions than one check reads", async () => {
    await writeStory(5);
    const tooMany = STORY_CHECK_LIMITS.uses + 1;
    await prisma.$executeRaw`
      INSERT INTO "story_fact_uses" ("id", "projectId", "factId", "operator", "value", "sortOrder", "lineId")
      SELECT 'many' || n, f."projectId", f."id", 'AT_LEAST', n::text, n, ${HELLO}
      FROM "story_facts" f, generate_series(1, ${tooMany}::int) n
      WHERE f."name" = 'Approval'
    `;

    const { cutShort, conversationCount, questCount } = await check();

    expect({ cutShort, conversationCount, questCount }).toEqual({
      cutShort: "story",
      conversationCount: 0,
      questCount: 0,
    });
  }, 60_000);

  it("checks a world once at a time", async () => {
    await writeStory(5);

    // Whichever check comes first waits for the table until the other answered.
    const answers = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE "conversation_lines"`;
      const checks = [1, 2].map(() =>
        world.call("get", "/story-check").then((res) => res),
      );
      await Promise.race(checks);
      return checks;
    });
    const statuses = (await Promise.all(answers)).map(({ status }) => status);

    expect(statuses.sort()).toEqual([200, 409]);
    await check();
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
