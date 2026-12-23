import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { clientId, questWorld, type QuestWorld } from "../test/quest-world";
import type { Member } from "../test/world-members";

const ARRIVE = clientId("cardarrive");
const HELLO = clientId("linehello");

/** Links to and from quests and conversations, and finding them by search. */
describe("Quests in links and search (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  let player: Member;
  let mira: { id: string; slug: string };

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

  /** One quest shown to players and one hidden, and a conversation, all about Mira. */
  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
    player = await world.join("PLAYER", "Tess");
    mira = await world.entity("CHARACTER", "Mira");
    await world
      .call("post", "/quests", {
        name: "The Quiet Relay",
        summary: "Find [[Mira]] at the lighthouse.",
        notes: "[[Mira]] lies about the lighthouse.",
        shownToPlayers: true,
      })
      .expect(201);
    await world
      .call("patch", "/quests/the-quiet-relay/flow", {
        nodes: [
          {
            id: ARRIVE,
            kind: "STEP",
            title: "Arrive",
            description: "[[Mira]] guards the lighthouse.",
          },
        ],
      })
      .expect(200);
    await world
      .call("post", "/quests", {
        name: "The Betrayal",
        summary: "[[Mira]] burns the lighthouse.",
      })
      .expect(201);
    await world.call("post", "/conversations", { name: "Meeting" }).expect(201);
    await world
      .call("patch", "/conversations/meeting/lines", {
        lines: [
          { id: HELLO, kind: "LINE", text: "[[Mira]] lit the lighthouse." },
        ],
      })
      .expect(200);
  });

  type Reader = QuestWorld["owner"];

  async function mentions(reader: Reader) {
    const res = await world
      .as(
        reader,
        "get",
        `/references/backlinks?targetModel=Entity&targetId=${mira.id}`,
      )
      .expect(200);
    return (
      res.body as {
        source: { model: string; title: string };
        mentions: { field: string }[];
      }[]
    )
      .map(({ source, mentions }) => [
        source.model,
        source.title,
        mentions.map((mention) => mention.field).sort(),
      ])
      .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  }

  async function resolved(reader: Reader, target: string) {
    const res = await world
      .as(
        reader,
        "get",
        `/references/resolve?target=${encodeURIComponent(target)}`,
      )
      .expect(200);
    return res.body as Record<string, { status: string }>;
  }

  it("lists every quest and conversation whose text links to a record, to an author", async () => {
    expect(await mentions(world.owner)).toEqual([
      ["Conversation", "Meeting", [`line.${HELLO}`]],
      ["Quest", "The Betrayal", ["summary"]],
      ["Quest", "The Quiet Relay", [`card.${ARRIVE}`, "notes", "summary"]],
    ]);
  });

  it("lists only the summary of a shown quest to a player", async () => {
    expect(await mentions(player)).toEqual([
      ["Quest", "The Quiet Relay", ["summary"]],
    ]);
  });

  it("stops listing a quest to a player once it is hidden again", async () => {
    await world
      .call("patch", "/quests/the-quiet-relay", { shownToPlayers: false })
      .expect(200);

    expect(await mentions(player)).toEqual([]);
  });

  it.each(["The Quiet Relay", "Quest:The Quiet Relay"])(
    "resolves the link %s to a shown quest for an author and a player",
    async (target) => {
      for (const reader of [world.owner, player]) {
        expect(await resolved(reader, target)).toMatchObject({
          [target]: {
            status: "resolved",
            target: { model: "Quest", slug: "the-quiet-relay" },
          },
        });
      }
    },
  );

  it("answers a player's link to a hidden quest as a link to nothing", async () => {
    const hidden = await resolved(player, "The Betrayal");
    const missing = await resolved(player, "No Such Quest");

    expect(hidden["The Betrayal"]).toEqual(missing["No Such Quest"]);
    expect(await resolved(world.owner, "The Betrayal")).toMatchObject({
      "The Betrayal": { status: "resolved" },
    });
  });

  it("rewrites links in summaries, notes, cards, and lines when a record is renamed", async () => {
    await world
      .call("patch", "/entities/mira", { name: "Mira Vale" })
      .expect(200);

    const quest = await world
      .call("get", "/quests/the-quiet-relay")
      .expect(200);
    expect([
      quest.body.summary,
      quest.body.notes,
      quest.body.nodes[0].description,
    ]).toEqual([
      "Find [[Mira Vale]] at the lighthouse.",
      "[[Mira Vale]] lies about the lighthouse.",
      "[[Mira Vale]] guards the lighthouse.",
    ]);
    const conversation = await world
      .call("get", "/conversations/meeting")
      .expect(200);
    expect(conversation.body.lines[0].text).toBe(
      "[[Mira Vale]] lit the lighthouse.",
    );
  });

  it("restores the links in quest text when a player undoes renaming their own character", async () => {
    await prisma.characterAssignment.create({
      data: {
        projectId: world.projectId,
        entityId: mira.id,
        memberId: player.memberId,
      },
    });
    const renamed = await world
      .as(player, "patch", "/entities/mira", { name: "Mira Vale" })
      .expect(200);
    const entry =
      renamed.headers["loreum-history-entry"] ??
      (
        await prisma.ledgerEntry.findFirstOrThrow({
          where: { targetId: mira.id, operation: "UPDATE" },
        })
      ).id;

    await world.as(player, "post", `/history/${entry}/undo`).expect(200);

    const quest = await world
      .call("get", "/quests/the-quiet-relay")
      .expect(200);
    expect(quest.body.nodes[0].description).toBe(
      "[[Mira]] guards the lighthouse.",
    );
  });

  async function found(reader: Reader, text: string) {
    const res = await world.as(reader, "get", `/search?q=${text}`).expect(200);
    return (res.body.results as { kind: string; name: string }[])
      .map(({ kind, name }) => `${kind}: ${name}`)
      .sort();
  }

  describe("while quests are off", () => {
    beforeEach(() => {
      process.env.QUESTS_ENABLED = "false";
    });
    afterEach(() => {
      process.env.QUESTS_ENABLED = "true";
    });

    it("finds no quest or conversation by search", async () => {
      await world.entity("LOCATION", "Old lighthouse");

      expect(await found(world.owner, "lighthouse")).toEqual([
        "entity: Old lighthouse",
      ]);
      expect(await found(world.owner, "lighthouse&types=quest")).toEqual([]);
    });

    it("reads a link to a quest as a link to nothing, without suggesting quests", async () => {
      expect(await resolved(world.owner, "The Quiet Relay")).toEqual({
        "The Quiet Relay": { status: "unresolved", suggestions: [] },
      });
      await world
        .call("patch", "/entities/mira", { summary: "Knows [[The Quiet]]." })
        .expect(200);
      const res = await world.call("get", "/references/unresolved").expect(200);
      expect(res.body).toEqual([
        {
          source: expect.objectContaining({ model: "Entity", title: "Mira" }),
          references: [
            expect.objectContaining({ target: "The Quiet", suggestions: [] }),
          ],
        },
      ]);
    });

    it("lists no mention in a quest or conversation, and no mentions of a quest", async () => {
      const quest = await prisma.quest.findFirstOrThrow();

      expect(await mentions(world.owner)).toEqual([]);
      await world
        .call(
          "get",
          `/references/backlinks?targetModel=Quest&targetId=${quest.id}`,
        )
        .expect(404);
    });

    it("still rewrites the links in quests when a record is renamed", async () => {
      await world
        .call("patch", "/entities/mira", { name: "Mira Vale" })
        .expect(200);

      process.env.QUESTS_ENABLED = "true";
      const quest = await world
        .call("get", "/quests/the-quiet-relay")
        .expect(200);
      expect(quest.body.summary).toBe("Find [[Mira Vale]] at the lighthouse.");
      expect(await mentions(world.owner)).toHaveLength(3);
    });
  });

  describe("search", () => {
    it("finds quests and conversations by any of their text for an author", async () => {
      expect(await found(world.owner, "lighthouse")).toEqual([
        "conversation: Meeting",
        "quest: The Betrayal",
        "quest: The Quiet Relay",
      ]);
    });

    it("finds a shown quest for a player by its summary", async () => {
      expect(await found(player, "lighthouse")).toEqual([
        "quest: The Quiet Relay",
      ]);
    });

    it.each(["guards", "lies", "burns", "lit"])(
      "finds nothing for a player by %s, a word only authors read",
      async (word) => {
        expect(await found(world.owner, word)).toHaveLength(1);
        expect(await found(player, word)).toEqual([]);
      },
    );
  });
});
