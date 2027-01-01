import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  Conversation,
  Quest,
  StoryCheckResult,
  StoryFact,
} from "@loreum/types";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { questWorld, type QuestWorld } from "../test/quest-world";

const QUEST_TOOLS = [
  "list_quests",
  "get_quest",
  "list_conversations",
  "get_conversation",
  "list_story_facts",
  "check_story",
  "story_facts",
  "conversations",
  "quests",
];

/** Writing, reading, and deleting quests and conversations as an AI client. */
describe("MCP quest tools (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  let ai: TestMcpClient;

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

  async function connect(userId: string) {
    const { key } = await module
      .get(ApiKeysService)
      .create(world.projectId, userId, {
        name: "ai",
        permissions: "READ_WRITE",
      });
    return new TestMcpClient(app, `/v1/mcp/${world.slug}`, key);
  }

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
    await world.entity("CHARACTER", "Mira");
    await world.entity("LOCATION", "Harbor");
    ai = await connect(world.owner.userId);
  });

  async function call<T>(name: string, args: object): Promise<T> {
    const res = await ai.call<T>(name, args);
    expect(res.ok, res.text).toBe(true);
    return res.data;
  }

  /** A conversation with one ending, and a quest that starts with it. */
  async function writeQuest() {
    const talk = await call<{
      results: { edit_lines: { ids: Record<string, string> }[] };
    }>("conversations", {
      create: [{ name: "Meeting" }],
      edit_lines: [
        {
          conversationSlug: "meeting",
          lines: [
            {
              id: "hello",
              kind: "LINE",
              text: "Will you help?",
              speakerSlug: "mira",
            },
            { id: "yes", kind: "REPLY", parentId: "hello", text: "Yes." },
            { id: "agrees", kind: "ENDING", parentId: "yes", text: "Agrees" },
          ],
        },
      ],
    });
    const lineIds = talk.results.edit_lines[0]!.ids;
    const quest = await call<{
      historyEntryId: string;
      results: { edit_flow: { ids: Record<string, string> }[] };
    }>("quests", {
      create: [{ name: "Relay", giverSlug: "mira", locationSlug: "harbor" }],
      edit_flow: [
        {
          questSlug: "relay",
          nodes: [
            { id: "talk", kind: "CONVERSATION", conversationSlug: "meeting" },
            {
              id: "peace",
              kind: "ENDING",
              title: "Peace",
              y: 200,
              characterSlugs: ["mira"],
            },
          ],
          paths: [
            {
              id: "agreed",
              fromNodeId: "talk",
              toNodeId: "peace",
              endingLineId: lineIds.agrees,
              points: [{ x: 40, y: 160 }],
            },
          ],
        },
      ],
    });
    return { lineIds, quest };
  }

  it("takes a droid as giver and speaker only once droids are marked as characters", async () => {
    const type = await world
      .call("post", "/entity-types", { name: "Droids" })
      .expect(201);
    await world.entity("ITEM", "K-7", { item: { itemTypeId: type.body.id } });
    const quest = { create: [{ name: "Relay", giverSlug: "k-7" }] };
    const talk = {
      create: [{ name: "Meeting" }],
      edit_lines: [
        {
          conversationSlug: "meeting",
          lines: [
            { id: "hello", kind: "LINE", text: "Halt.", speakerSlug: "k-7" },
          ],
        },
      ],
    };
    const early = [
      await ai.call("quests", quest),
      await ai.call("conversations", talk),
    ];
    expect(early.map((res) => res.ok)).toEqual([false, false]);
    expect(early.map((res) => res.text)).toEqual([
      expect.stringContaining("is not a character or an organization"),
      expect.stringContaining("is not a character in this world"),
    ]);

    await world
      .call("patch", "/entity-types/droids", { actsAsCharacter: true })
      .expect(200);
    await call("quests", quest);
    await call("conversations", talk);

    const read = await call<Quest>("get_quest", { questSlug: "relay" });
    const said = await call<Conversation>("get_conversation", {
      conversationSlug: "meeting",
    });
    expect(read.giver?.name).toBe("K-7");
    expect(said.lines.map((line) => line.speaker?.name)).toEqual(["K-7"]);
  });

  it("connects new cards and lines by the names one call gives them", async () => {
    const { lineIds, quest } = await writeQuest();
    const ids = quest.results.edit_flow[0]!.ids;

    const read = await call<Quest>("get_quest", { questSlug: "relay" });
    expect(read).toMatchObject({
      giver: { name: "Mira" },
      location: { name: "Harbor" },
      nodes: [
        { id: ids.talk, title: "Meeting" },
        { id: ids.peace, title: "Peace", characters: [{ name: "Mira" }] },
      ],
      paths: [
        {
          id: ids.agreed,
          fromNodeId: ids.talk,
          toNodeId: ids.peace,
          label: "Agrees",
          endingLineId: lineIds.agrees,
          points: [{ x: 40, y: 160 }],
        },
      ],
    });
    const conversation = await call<Conversation>("get_conversation", {
      conversationSlug: "meeting",
    });
    expect(conversation.lines.map((line) => line.id)).toEqual([
      lineIds.hello,
      lineIds.yes,
      lineIds.agrees,
    ]);
  });

  it("saves one call as one history entry that undo_change reverses whole", async () => {
    const { quest } = await writeQuest();

    await call("undo_change", { entryId: quest.historyEntryId });

    expect(await prisma.quest.count()).toBe(0);
    expect(await prisma.conversation.count()).toBe(1);
  });

  it("refuses a bad flowchart with the names the call used, and saves nothing", async () => {
    await writeQuest();

    const res = await ai.call<{ error: string }>("quests", {
      update: [{ questSlug: "relay", status: "ACTIVE" }],
      edit_flow: [
        {
          questSlug: "relay",
          nodes: [{ id: "extra", kind: "STEP" }],
          paths: [{ id: "on", fromNodeId: "extra", toNodeId: "nowhere" }],
        },
      ],
    });

    expect(res.ok).toBe(false);
    expect(res.data.error).toBe(
      'edit_flow[0] failed, so nothing was saved: The path "on" leads to "nowhere", which is not a card of this quest.',
    );
    const quest = await prisma.quest.findFirstOrThrow();
    expect(quest.status).toBe("PLANNED");
  });

  it("deletes a quest and then the conversation it used in one call", async () => {
    await writeQuest();

    await call("delete", {
      items: [
        { kind: "quest", slug: "relay" },
        { kind: "conversation", slug: "meeting" },
      ],
    });

    expect(await prisma.quest.count()).toBe(0);
    expect(await prisma.conversation.count()).toBe(0);
  });

  it("finds a quest with search and returns it as text with fetch", async () => {
    await writeQuest();

    const { results } = await call<{ results: { id: string }[] }>("search", {
      query: "Relay",
    });
    expect(results.map(({ id }) => id)).toEqual(["quest:relay"]);
    const { text } = await call<{ text: string }>("fetch", {
      id: "quest:relay",
    });

    expect(text).toBe(
      [
        "# Relay",
        "Status: PLANNED\nQuest giver: Mira\nLocation: Harbor\nShown to players: no",
        "## Flowchart",
        "### Meeting (conversation)",
        "- Agrees: leads to Peace",
        "### Peace (ending)",
        "Characters: Mira",
      ].join("\n\n"),
    );
  });

  it("returns a conversation as text with each line under the one it follows", async () => {
    await writeQuest();

    const { text } = await call<{ text: string }>("fetch", {
      id: "conversation:meeting",
    });

    expect(text).toBe(
      "# Meeting\n\n## Lines\n\n- Mira: Will you help?\n  - Reply: Yes.\n    - Ending: Agrees",
    );
  });

  it("creates a number fact, uses it by its words, and lists where", async () => {
    const made = await call<{ results: { create: StoryFact[] } }>(
      "story_facts",
      { create: [{ name: "Approval", type: "NUMBER", startValue: 10 }] },
    );
    const approval = made.results.create[0]!;
    const { lineIds } = await writeQuest();
    await call("conversations", {
      edit_lines: [
        {
          conversationSlug: "meeting",
          lines: [
            {
              id: lineIds.yes,
              onlyIf: ["Approval is at least 5"],
              makesTrue: ["Approval goes up by 2", "Met Mira"],
            },
          ],
        },
      ],
    });

    const listed = await call<StoryFact[]>("list_story_facts", {});

    const place = {
      kind: "conversation",
      name: "Meeting",
      slug: "meeting",
      part: { id: lineIds.yes, text: "Yes." },
    };
    expect(listed).toMatchObject([
      {
        id: approval.id,
        type: "NUMBER",
        startValue: 10,
        checkedBy: [{ ...place, operator: "AT_LEAST", value: 5 }],
        changedBy: [{ ...place, operator: "ADD", value: 2 }],
      },
      {
        name: "Met Mira",
        type: "BOOLEAN",
        checkedBy: [],
        changedBy: [{ ...place, operator: "SET", value: true }],
      },
    ]);
  });

  it("renames a fact and merges it into another", async () => {
    const made = await call<{ results: { create: StoryFact[] } }>(
      "story_facts",
      { create: [{ name: "Trust", type: "NUMBER" }, { name: "Has the key" }] },
    );
    const [trust, key] = made.results.create;
    const { lineIds } = await writeQuest();
    await call("conversations", {
      edit_lines: [
        {
          conversationSlug: "meeting",
          lines: [{ id: lineIds.yes, makesTrue: ["Owns the key"] }],
        },
      ],
    });
    const owns = (await call<StoryFact[]>("list_story_facts", {})).find(
      (fact) => fact.name === "Owns the key",
    )!;

    await call("story_facts", {
      update: [{ factId: trust!.id, name: "Approval" }],
      merge: [{ factId: owns.id, intoFactId: key!.id }],
    });

    const listed = await call<StoryFact[]>("list_story_facts", {});
    expect(listed.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: trust!.id, name: "Approval" },
      { id: key!.id, name: "Has the key" },
    ]);
    expect(listed[1]!.changedBy.map((use) => use.part.id)).toEqual([
      lineIds.yes,
    ]);
  });

  it("checks the story and names the line with a problem", async () => {
    const { lineIds } = await writeQuest();
    await call("conversations", {
      edit_lines: [
        {
          conversationSlug: "meeting",
          lines: [
            { id: "no", kind: "REPLY", parentId: lineIds.hello, text: "No." },
          ],
        },
      ],
    });

    const { problems } = await call<StoryCheckResult>("check_story", {});

    expect(problems).toMatchObject([
      { kind: "dead-end", certain: true, place: { slug: "meeting" } },
    ]);
  });

  it("writes conditions and outcomes by the ids of their facts", async () => {
    await writeQuest();
    const { results } = await call<{
      results: { create: StoryFact[] };
    }>("story_facts", { create: [{ name: "Approval", type: "NUMBER" }] });
    const factId = results.create[0]!.id;
    const { lines } = await call<Conversation>("get_conversation", {
      conversationSlug: "meeting",
    });

    await call("conversations", {
      edit_lines: [
        {
          conversationSlug: "meeting",
          lines: [
            {
              id: lines[0]!.id,
              conditions: [{ factId, operator: "AT_LEAST", value: 5 }],
              outcomes: [{ factId, operator: "ADD", value: 1 }],
            },
          ],
        },
      ],
    });

    const after = await call<Conversation>("get_conversation", {
      conversationSlug: "meeting",
    });
    expect(after.lines[0]).toMatchObject({
      conditions: [{ fact: { id: factId }, operator: "AT_LEAST", value: 5 }],
      onlyIf: ["Approval is at least 5"],
      makesTrue: ["Approval goes up by 1"],
    });
  });

  it("limits how often a connection may check the story, as the route does", async () => {
    const setting = process.env.THROTTLE_DISABLED;
    process.env.THROTTLE_DISABLED = "false";
    try {
      const first = await ai.call("check_story", {});
      const second = await ai.call("check_story", {});
      expect(first.ok, first.text).toBe(true);
      expect(second.ok).toBe(false);
      expect(second.text).toContain("Too many calls. Try again in 1 second.");
    } finally {
      process.env.THROTTLE_DISABLED = setting;
    }
  });

  it("offers a player's connection the shown quests and no other quest tool", async () => {
    await writeQuest();
    await call("quests", {
      create: [{ name: "The Betrayal" }],
      update: [{ questSlug: "relay", shownToPlayers: true }],
    });
    const player = await world.join("PLAYER", "Tess");
    await prisma.worldMember.update({
      where: { id: player.memberId },
      data: { canConnectAi: true },
    });
    const playerAi = await connect(player.userId);

    const tools = (await playerAi.listToolsFull()).map((tool) => tool.name);
    const list = await playerAi.call<object[]>("list_quests", {});

    expect(tools.filter((name) => QUEST_TOOLS.includes(name))).toEqual([
      "list_quests",
      "get_quest",
    ]);
    expect(list.data).toEqual([
      {
        id: expect.any(String),
        name: "Relay",
        slug: "relay",
        status: "PLANNED",
        giver: expect.objectContaining({ name: "Mira" }),
      },
    ]);
  });

  it("finds and fetches no quest or conversation while quests are off", async () => {
    await world.call("post", "/quests", { name: "Lamp" }).expect(201);
    await world.call("post", "/conversations", { name: "Lamp" }).expect(201);
    process.env.QUESTS_ENABLED = "false";
    try {
      const tools = await ai.listToolsFull();
      expect(
        JSON.stringify(
          tools.filter((tool) =>
            ["search", "fetch", "search_project"].includes(tool.name),
          ),
        ),
      ).not.toMatch(/quest|conversation/i);
      expect(await call("search_project", { query: "Lamp" })).toMatchObject({
        results: [],
      });
      for (const id of ["quest:lamp", "conversation:lamp"]) {
        const res = await ai.call("fetch", { id });
        expect(res.ok).toBe(false);
        expect(res.text).toContain("Unknown document id");
      }
    } finally {
      process.env.QUESTS_ENABLED = "true";
    }
  });

  it("offers no quest tool or delete kind while quests are off", async () => {
    process.env.QUESTS_ENABLED = "false";
    try {
      const tools = await ai.listToolsFull();
      const names = tools.map((tool) => tool.name);
      const remove = tools.find((tool) => tool.name === "delete")!;

      expect(names.filter((name) => QUEST_TOOLS.includes(name))).toEqual([]);
      expect(JSON.stringify(remove)).not.toMatch(/quest|conversation/i);
    } finally {
      process.env.QUESTS_ENABLED = "true";
    }
  });
});
