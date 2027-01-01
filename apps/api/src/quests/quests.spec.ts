import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { lockRecord } from "../audit/record-snapshot";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { heldTransaction, sessionsWait } from "../test/held-transaction";
import {
  clientId,
  holds,
  makes,
  questWorld,
  type QuestWorld,
} from "../test/quest-world";

const HISTORY_HEADER = "loreum-history-entry";

const ARRIVE = clientId("cardarrive");
const DECIDE = clientId("carddecide");
const PEACE = clientId("cardpeace");
const WAR = clientId("cardwar");
const TALK = clientId("cardtalk");
const ON = clientId("pathon");
const SPARE = clientId("pathspare");
const FIGHT = clientId("pathfight");

/** Arrive, then a choice between two endings. */
const FLOW = {
  nodes: [
    { id: ARRIVE, kind: "STEP", title: "Arrive", x: 0, y: 0 },
    { id: DECIDE, kind: "CHOICE", title: "Decide", x: 0, y: 200 },
    { id: PEACE, kind: "ENDING", title: "Peace", x: -100, y: 400 },
    { id: WAR, kind: "ENDING", title: "War", x: 100, y: 400 },
  ],
  paths: [
    { id: ON, fromNodeId: ARRIVE, toNodeId: DECIDE },
    { id: SPARE, fromNodeId: DECIDE, toNodeId: PEACE, label: "Spare them" },
    { id: FIGHT, fromNodeId: DECIDE, toNodeId: WAR, label: "Fight" },
  ],
};

describe("Quests (integration)", () => {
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
  });

  async function createQuest(name: string, extra: object = {}) {
    const res = await world
      .call("post", "/quests", { name, ...extra })
      .expect(201);
    return res.body as { id: string; slug: string };
  }

  const changeFlow = (slug: string, change: object) =>
    world.call("patch", `/quests/${slug}/flow`, change);

  async function historyCount() {
    return prisma.ledgerEntry.count({ where: { projectId: world.projectId } });
  }

  describe("details", () => {
    it("creates a hidden, planned quest with the records it links to", async () => {
      const mira = await world.entity("CHARACTER", "Mira");
      const harbor = await world.entity("LOCATION", "Harbor");
      const work = await world
        .call("post", "/storyboard/works", {
          title: "Season One",
          chronologicalOrder: 1,
          releaseOrder: 1,
        })
        .expect(201);
      const chapter = await world
        .call("post", `/storyboard/works/${work.body.slug}/chapters`, {
          title: "Landfall",
          sequenceNumber: 1,
        })
        .expect(201);

      const res = await world
        .call("post", "/quests", {
          name: "The Quiet Relay",
          summary: "Carry the lamp.",
          notes: "Mira is lying.",
          giverId: mira.id,
          locationId: harbor.id,
          reward: "500 gold",
          recommendedLevel: "3-5",
          chapterId: chapter.body.id,
        })
        .expect(201);

      expect(res.body).toEqual({
        id: expect.any(String),
        name: "The Quiet Relay",
        slug: "the-quiet-relay",
        summary: "Carry the lamp.",
        notes: "Mira is lying.",
        status: "PLANNED",
        shownToPlayers: false,
        giver: {
          id: mira.id,
          name: "Mira",
          slug: "mira",
          imageUrl: null,
          imageCrop: null,
        },
        location: {
          id: harbor.id,
          name: "Harbor",
          slug: "harbor",
          imageUrl: null,
          imageCrop: null,
        },
        reward: "500 gold",
        recommendedLevel: "3-5",
        part: {
          chapterId: chapter.body.id,
          title: "Landfall",
          workTitle: "Season One",
          workSlug: work.body.slug,
        },
        stepCount: 0,
        endingCount: 0,
        updatedAt: expect.any(String),
        nodes: [],
        paths: [],
      });
      expect(res.headers[HISTORY_HEADER]).toEqual(expect.any(String));
    });

    it("gives a renamed quest a new slug and keeps what the request leaves out", async () => {
      const quest = await createQuest("The Quiet Relay", { reward: "Gold" });

      const res = await world
        .call("patch", `/quests/${quest.slug}`, { name: "The Loud Relay" })
        .expect(200);

      expect(res.body).toMatchObject({
        id: quest.id,
        name: "The Loud Relay",
        slug: "the-loud-relay",
        reward: "Gold",
      });
      await world.call("get", `/quests/${quest.slug}`).expect(404);
    });

    it.each(["Phrases", "Import", "Conversations"])(
      "gives a quest named %s a slug that is not one of the site's own pages",
      async (name) => {
        const quest = await createQuest(name);

        expect(quest.slug).toBe(`${name.toLowerCase()}-1`);
      },
    );

    it("writes no history entry when a request changes nothing", async () => {
      const quest = await createQuest("Relay", {
        summary: "Find out why.",
        reward: "500 gold",
      });
      const stored = await prisma.quest.findUniqueOrThrow({
        where: { id: quest.id },
      });
      const entries = await historyCount();

      const res = await world
        .call("patch", `/quests/${quest.slug}`, {
          name: "Relay",
          summary: " Find out why. ",
          reward: "500 gold",
          giverId: null,
          status: "PLANNED",
        })
        .expect(200);

      expect(res.headers).not.toHaveProperty(HISTORY_HEADER);
      expect(await historyCount()).toBe(entries);
      expect(
        await prisma.quest.findUniqueOrThrow({ where: { id: quest.id } }),
      ).toEqual(stored);
    });

    it("lists quests by name with how many steps and endings each has", async () => {
      await createQuest("Winter Market");
      const relay = await createQuest("Relay");
      await changeFlow(relay.slug, FLOW).expect(200);

      const res = await world.call("get", "/quests").expect(200);

      expect(
        (
          res.body as { name: string; stepCount: number; endingCount: number }[]
        ).map((q) => [q.name, q.stepCount, q.endingCount]),
      ).toEqual([
        ["Relay", 2, 2],
        ["Winter Market", 0, 0],
      ]);
    });

    it("deletes a quest with its flowchart", async () => {
      const quest = await createQuest("Relay");
      await changeFlow(quest.slug, FLOW).expect(200);

      await world.call("delete", `/quests/${quest.slug}`).expect(204);

      await world.call("get", `/quests/${quest.slug}`).expect(404);
      expect(await prisma.questNode.count()).toBe(0);
    });

    it.each([
      [
        "giverId",
        "LOCATION",
        "is not a character or an organization in this world.",
      ],
      ["locationId", "CHARACTER", "is not a location in this world."],
    ])("refuses a %s of another type", async (field, type, reason) => {
      const other = await world.entity(type, "Harbor");

      const res = await world
        .call("post", "/quests", { name: "Relay", [field]: other.id })
        .expect(400);

      expect(res.body.message).toBe(`${field} "${other.id}" ${reason}`);
    });

    it("lets an organization give a quest", async () => {
      const guild = await world.entity("ORGANIZATION", "Miners' Guild");

      const res = await world
        .call("post", "/quests", { name: "Relay", giverId: guild.id })
        .expect(201);

      expect(res.body.giver.name).toBe("Miners' Guild");
    });

    it("lets a record give a quest once its type is marked as characters", async () => {
      const type = await world
        .call("post", "/entity-types", { name: "Droids" })
        .expect(201);
      expect(type.body.actsAsCharacter).toBe(false);
      const droid = await world.entity("ITEM", "K-7", {
        item: { itemTypeId: type.body.id },
      });
      const quest = { name: "Relay", giverId: droid.id };
      await world.call("post", "/quests", quest).expect(400);

      const marked = await world
        .call("patch", "/entity-types/droids", { actsAsCharacter: true })
        .expect(200);

      expect(marked.body.actsAsCharacter).toBe(true);
      const res = await world.call("post", "/quests", quest).expect(201);
      expect(res.body.giver.name).toBe("K-7");
    });

    it("keeps a droid as the giver, but takes no other, once droids stop being characters", async () => {
      const type = await world
        .call("post", "/entity-types", {
          name: "Droids",
          actsAsCharacter: true,
        })
        .expect(201);
      const item = { itemTypeId: type.body.id };
      const droid = await world.entity("ITEM", "K-7", { item });
      const other = await world.entity("ITEM", "R-1", { item });
      await world
        .call("post", "/quests", { name: "Relay", giverId: droid.id })
        .expect(201);
      await world
        .call("patch", "/entity-types/droids", { actsAsCharacter: false })
        .expect(200);

      const kept = await world
        .call("patch", "/quests/relay", {
          status: "ACTIVE",
          giverId: droid.id,
        })
        .expect(200);
      const refused = await world
        .call("patch", "/quests/relay", { giverId: other.id })
        .expect(400);

      expect(kept.body).toMatchObject({
        status: "ACTIVE",
        giver: { name: "K-7" },
      });
      expect(refused.body.message).toBe(
        `giverId "${other.id}" is not a character or an organization in this world.`,
      );
    });

    it.each([
      ["a name with link syntax", { name: "The [[Relay]]" }],
      ["an unknown status", { name: "Relay", status: "RUMORED" }],
      ["a null status", { name: "Relay", status: null }],
      ["text for shownToPlayers", { name: "Relay", shownToPlayers: "false" }],
    ])("refuses %s", async (_what, body) => {
      await world.call("post", "/quests", body).expect(400);

      expect(await prisma.quest.count()).toBe(0);
    });
  });

  describe("the flowchart", () => {
    it("saves cards and the paths between them in one history entry", async () => {
      const quest = await createQuest("Relay");
      const entriesBefore = await historyCount();

      const res = await changeFlow(quest.slug, FLOW).expect(200);

      expect(await historyCount()).toBe(entriesBefore + 1);
      expect(
        (res.body.nodes as { title: string }[]).map((node) => node.title),
      ).toEqual(["Arrive", "Decide", "Peace", "War"]);
      expect(res.body.paths).toEqual([
        {
          id: ON,
          fromNodeId: ARRIVE,
          toNodeId: DECIDE,
          label: "",
          conditions: [],
          outcomes: [],
          onlyIf: [],
          makesTrue: [],
          sortOrder: 0,
          endingLineId: null,
          points: [],
        },
        {
          id: SPARE,
          fromNodeId: DECIDE,
          toNodeId: PEACE,
          label: "Spare them",
          conditions: [],
          outcomes: [],
          onlyIf: [],
          makesTrue: [],
          sortOrder: 0,
          endingLineId: null,
          points: [],
        },
        {
          id: FIGHT,
          fromNodeId: DECIDE,
          toNodeId: WAR,
          label: "Fight",
          conditions: [],
          outcomes: [],
          onlyIf: [],
          makesTrue: [],
          sortOrder: 1,
          endingLineId: null,
          points: [],
        },
      ]);
    });

    describe("the points a line passes through", () => {
      const BEND = [
        { x: 300, y: 90 },
        { x: -40, y: 160 },
      ];
      const pointsOf = (body: { paths: { id: string; points: object[] }[] }) =>
        body.paths.find((path) => path.id === SPARE)!.points;
      const readPoints = async (slug: string) =>
        pointsOf((await world.call("get", `/quests/${slug}`).expect(200)).body);

      it("are saved in order, kept when the line leads to another card, and undone", async () => {
        const quest = await createQuest("Relay");
        await changeFlow(quest.slug, FLOW).expect(200);
        const bent = await changeFlow(quest.slug, {
          paths: [{ id: SPARE, points: BEND }],
        }).expect(200);
        expect(pointsOf(bent.body)).toEqual(BEND);

        const led = await changeFlow(quest.slug, {
          paths: [{ id: SPARE, toNodeId: WAR }],
        }).expect(200);
        expect(pointsOf(led.body)).toEqual(BEND);

        const straight = await changeFlow(quest.slug, {
          paths: [{ id: SPARE, points: [] }],
        }).expect(200);
        expect(pointsOf(straight.body)).toEqual([]);
        await world.undo(straight).expect(200);
        expect(await readPoints(quest.slug)).toEqual(BEND);
        await world.undo(led).expect(200);
        await world.undo(bent).expect(200);
        expect(await readPoints(quest.slug)).toEqual([]);
      });

      it("go with the line, and come back when that is undone", async () => {
        const quest = await createQuest("Relay");
        await changeFlow(quest.slug, FLOW).expect(200);
        await changeFlow(quest.slug, {
          paths: [{ id: SPARE, points: BEND }],
        }).expect(200);
        for (const change of [
          { paths: [{ id: SPARE, toNodeId: null }] },
          { deleteNodeIds: [PEACE] },
        ]) {
          const gone = await changeFlow(quest.slug, change).expect(200);
          expect(pointsOf(gone.body)).toEqual([]);
          await world.undo(gone).expect(200);
          expect(await readPoints(quest.slug)).toEqual(BEND);
        }
        const deleted = await changeFlow(quest.slug, {
          deletePathIds: [SPARE],
        }).expect(200);
        await world.undo(deleted).expect(200);
        expect(await readPoints(quest.slug)).toEqual(BEND);
      });

      it.each<[string, unknown]>([
        ["text that is not a number", [{ x: "left", y: 2 }]],
        ["a missing coordinate", [{ x: 1 }]],
        ["a fraction", [{ x: 1.5, y: 2 }]],
        ["a place too far away", [{ x: 1e9, y: 2 }]],
        ["nothing", null],
        ["too many points", Array.from({ length: 51 }, () => ({ x: 1, y: 2 }))],
      ])("refuses %s", async (_, points) => {
        const quest = await createQuest("Relay");
        await changeFlow(quest.slug, FLOW).expect(200);
        await changeFlow(quest.slug, {
          paths: [{ id: SPARE, points }],
        }).expect(400);
      });
    });

    it("links a card to a place, an event, and characters", async () => {
      const quest = await createQuest("Relay");
      const harbor = await world.entity("LOCATION", "Harbor");
      const mira = await world.entity("CHARACTER", "Mira");
      const orrin = await world.entity("CHARACTER", "Orrin");
      const event = await world
        .call("post", "/timeline", { name: "Landing", date: "1200" })
        .expect(201);

      const res = await changeFlow(quest.slug, {
        nodes: [
          {
            id: ARRIVE,
            kind: "STEP",
            title: "Arrive",
            locationId: harbor.id,
            timelineEventId: event.body.id,
            characterIds: [orrin.id, mira.id, orrin.id],
          },
        ],
      }).expect(200);

      const [card] = res.body.nodes;
      expect(card.location.name).toBe("Harbor");
      expect(card.timelineEvent).toEqual({
        id: event.body.id,
        name: "Landing",
      });
      expect(card.characters.map((c: { name: string }) => c.name)).toEqual([
        "Mira",
        "Orrin",
      ]);
    });

    it("keeps a card's droid, but adds no other, once droids stop being characters", async () => {
      const type = await world
        .call("post", "/entity-types", {
          name: "Droids",
          actsAsCharacter: true,
        })
        .expect(201);
      const item = { itemTypeId: type.body.id };
      const droid = await world.entity("ITEM", "K-7", { item });
      const other = await world.entity("ITEM", "R-1", { item });
      const mira = await world.entity("CHARACTER", "Mira");
      const quest = await createQuest("Relay");
      await changeFlow(quest.slug, {
        nodes: [
          {
            id: ARRIVE,
            kind: "STEP",
            title: "Arrive",
            characterIds: [droid.id],
          },
        ],
      }).expect(200);
      await world
        .call("patch", "/entity-types/droids", { actsAsCharacter: false })
        .expect(200);
      const appear = (...characterIds: string[]) =>
        changeFlow(quest.slug, { nodes: [{ id: ARRIVE, characterIds }] });

      const kept = await appear(droid.id, mira.id).expect(200);
      const refused = await appear(droid.id, other.id).expect(400);

      expect(
        kept.body.nodes[0].characters.map((c: { name: string }) => c.name),
      ).toEqual(["K-7", "Mira"]);
      expect(refused.body.message).toBe(
        `characterIds "${other.id}" is not a character in this world.`,
      );
    });

    it("leads incoming paths nowhere when their card is deleted", async () => {
      const quest = await createQuest("Relay");
      await changeFlow(quest.slug, FLOW).expect(200);

      const res = await changeFlow(quest.slug, {
        deleteNodeIds: [DECIDE],
      }).expect(200);

      expect(res.body.paths).toEqual([
        expect.objectContaining({ id: ON, toNodeId: null }),
      ]);
    });

    it("writes no history entry when a change leaves the flowchart as it was", async () => {
      const quest = await createQuest("Relay");
      await changeFlow(quest.slug, FLOW).expect(200);
      const entries = await historyCount();

      const res = await changeFlow(quest.slug, {
        nodes: [{ id: ARRIVE, x: 0 }],
        deletePathIds: [clientId("gone")],
      }).expect(200);

      expect(res.headers).not.toHaveProperty(HISTORY_HEADER);
      expect(await historyCount()).toBe(entries);
    });

    it("saves nothing when one part of a change is refused", async () => {
      const quest = await createQuest("Relay");

      const res = await changeFlow(quest.slug, {
        nodes: FLOW.nodes,
        paths: [{ id: ON, fromNodeId: PEACE, toNodeId: ARRIVE }],
      }).expect(400);

      expect(res.body.message).toBe(`The ending "Peace" can't have paths.`);
      expect(await prisma.questNode.count()).toBe(0);
    });

    it("refuses a card id that another quest uses", async () => {
      const relay = await createQuest("Relay");
      const market = await createQuest("Market");
      await changeFlow(relay.slug, FLOW).expect(200);

      const res = await changeFlow(market.slug, {
        nodes: [{ id: ARRIVE, kind: "STEP" }],
      }).expect(409);

      expect(res.body.message).toBe(
        `The id "${ARRIVE}" is already used by a card in another record. Use a new id.`,
      );
    });

    it.each(["locationId", "timelineEventId", "conversationId"])(
      "refuses a card's %s that names nothing in this world",
      async (field) => {
        const quest = await createQuest("Relay");

        const res = await changeFlow(quest.slug, {
          nodes: [
            {
              id: ARRIVE,
              kind: field === "conversationId" ? "CONVERSATION" : "STEP",
              [field]: "elsewhere",
            },
          ],
        }).expect(400);

        expect(res.body.message).toMatch(new RegExp(`^${field} `));
      },
    );
  });

  describe("conversation cards", () => {
    const HELLO = clientId("linehello");
    const YES = clientId("linereplyyes");
    const NO = clientId("linereplyno");
    const AGREES = clientId("lineagrees");
    const REFUSES = clientId("linerefuses");

    /** "Will you help?" with a reply for each of two endings. */
    async function createConversation(speakerId: string | null = null) {
      const res = await world
        .call("post", "/conversations", { name: "Meeting the keeper" })
        .expect(201);
      await world
        .call("patch", `/conversations/${res.body.slug}/lines`, {
          lines: [
            { id: HELLO, kind: "LINE", text: "Will you help?", speakerId },
            { id: YES, kind: "REPLY", parentId: HELLO, text: "Yes." },
            { id: NO, kind: "REPLY", parentId: HELLO, text: "No." },
            {
              id: AGREES,
              kind: "ENDING",
              parentId: YES,
              text: "Agrees",
              makesTrue: ["Has the lamp"],
            },
            {
              id: REFUSES,
              kind: "ENDING",
              parentId: NO,
              text: "Refuses",
              onlyIf: ["Is angry"],
            },
          ],
        })
        .expect(200);
      return res.body as { id: string; slug: string };
    }

    it("shows the conversation's name, speakers, and one path per ending", async () => {
      const keeper = await world.entity("CHARACTER", "The Keeper");
      const conversation = await createConversation(keeper.id);
      const quest = await createQuest("Relay");

      const res = await changeFlow(quest.slug, {
        nodes: [
          { id: TALK, kind: "CONVERSATION", conversationId: conversation.id },
          { id: PEACE, kind: "ENDING", title: "Peace", y: 200 },
        ],
        paths: [
          {
            id: ON,
            fromNodeId: TALK,
            toNodeId: PEACE,
            endingLineId: REFUSES,
          },
        ],
      }).expect(200);

      expect(res.body.nodes[0]).toMatchObject({
        title: "Meeting the keeper",
        conversation: {
          id: conversation.id,
          name: "Meeting the keeper",
          slug: "meeting-the-keeper",
          speakers: [expect.objectContaining({ name: "The Keeper" })],
        },
      });
      expect(res.body.paths).toEqual([
        {
          id: null,
          fromNodeId: TALK,
          toNodeId: null,
          label: "Agrees",
          conditions: [],
          outcomes: [makes("Has the lamp")],
          onlyIf: [],
          makesTrue: ["Has the lamp"],
          sortOrder: 0,
          endingLineId: AGREES,
          points: [],
        },
        {
          id: ON,
          fromNodeId: TALK,
          toNodeId: PEACE,
          label: "Refuses",
          conditions: [holds("Is angry")],
          outcomes: [],
          onlyIf: ["Is angry"],
          makesTrue: [],
          sortOrder: 1,
          endingLineId: REFUSES,
          points: [],
        },
      ]);
    });

    it("gives a conversation without endings one path of its own, which can be connected", async () => {
      const conversation = await world
        .call("post", "/conversations", { name: "Small talk" })
        .expect(201);
      const quest = await createQuest("Relay");
      const added = await changeFlow(quest.slug, {
        nodes: [
          {
            id: TALK,
            kind: "CONVERSATION",
            conversationId: conversation.body.id,
          },
          { id: PEACE, kind: "ENDING", title: "Peace", y: 200 },
        ],
      }).expect(200);
      const otherwise = {
        id: null,
        fromNodeId: TALK,
        toNodeId: null,
        label: "",
        conditions: [],
        outcomes: [],
        onlyIf: [],
        makesTrue: [],
        sortOrder: 0,
        endingLineId: null,
        points: [],
      };
      expect(added.body.paths).toEqual([otherwise]);

      const connected = await changeFlow(quest.slug, {
        paths: [{ id: ON, fromNodeId: TALK, toNodeId: PEACE }],
      }).expect(200);
      expect(connected.body.paths).toEqual([
        { ...otherwise, id: ON, toNodeId: PEACE },
      ]);
    });

    it("connects an ending's path again when the ending's deletion is undone", async () => {
      const conversation = await createConversation();
      const quest = await createQuest("Relay");
      const connected = await changeFlow(quest.slug, {
        nodes: [
          { id: TALK, kind: "CONVERSATION", conversationId: conversation.id },
          { id: PEACE, kind: "ENDING", title: "Peace" },
        ],
        paths: [
          { id: ON, fromNodeId: TALK, toNodeId: PEACE, endingLineId: AGREES },
        ],
      }).expect(200);

      const deleted = await world
        .call("patch", `/conversations/${conversation.slug}/lines`, {
          deleteLineIds: [AGREES],
        })
        .expect(200);
      const without = await world
        .call("get", `/quests/${quest.slug}`)
        .expect(200);
      expect(
        without.body.paths.map((p: { endingLineId: string }) => p.endingLineId),
      ).toEqual([REFUSES]);

      await world.undo(deleted).expect(200);
      const restored = await world
        .call("get", `/quests/${quest.slug}`)
        .expect(200);
      expect(restored.body.paths).toEqual(connected.body.paths);
    });

    describe("adding an outcome from the card", () => {
      const FIRST = clientId("linefirst");
      const TAKEN = clientId("pathtaken");
      const outcome = (name: string, firstLineId = FIRST) => ({
        id: clientId(`end${name}`),
        nodeId: TALK,
        name,
        replyId: clientId(`reply${name}`),
        firstLineId,
      });

      /** A card for a conversation, whose only path leads to "Peace". */
      async function questWithPath(conversationId: string) {
        const quest = await createQuest("Relay");
        const res = await changeFlow(quest.slug, {
          nodes: [
            { id: TALK, kind: "CONVERSATION", conversationId },
            { id: PEACE, kind: "ENDING", title: "Peace", y: 200 },
          ],
          paths: [{ id: ON, fromNodeId: TALK, toNodeId: PEACE }],
        }).expect(200);
        return res.body as { slug: string; nodes: object[]; paths: object[] };
      }
      const emptyConversation = async () =>
        (
          await world
            .call("post", "/conversations", { name: "Small talk" })
            .expect(201)
        ).body as { id: string; slug: string };
      const linesOf = async (slug: string) => {
        const res = await world
          .call("get", `/conversations/${slug}`)
          .expect(200);
        return res.body.lines.map(
          (line: {
            id: string;
            parentId: string;
            kind: string;
            text: string;
          }) => [line.id, line.parentId, line.kind, line.text],
        );
      };
      const pathsOf = (body: {
        paths: { id: string; label: string; toNodeId: string }[];
      }) => body.paths.map(({ id, label, toNodeId }) => [id, label, toNodeId]);

      it("writes the reply and the ending with the card's path, and one undo takes all of it back", async () => {
        const conversation = await emptyConversation();
        const quest = await questWithPath(conversation.id);
        expect(quest.nodes[0]).toMatchObject({
          conversation: { takesOutcomes: true, openLineId: null },
        });

        const added = await changeFlow(quest.slug, {
          newOutcomes: [outcome("agrees")],
          paths: [
            {
              id: TAKEN,
              fromNodeId: TALK,
              toNodeId: PEACE,
              endingLineId: clientId("endagrees"),
            },
          ],
          deletePathIds: [ON],
        }).expect(200);

        expect(pathsOf(added.body)).toEqual([[TAKEN, "agrees", PEACE]]);
        expect(await linesOf(conversation.slug)).toEqual([
          [FIRST, null, "LINE", ""],
          [clientId("replyagrees"), FIRST, "REPLY", "agrees"],
          [clientId("endagrees"), clientId("replyagrees"), "ENDING", "agrees"],
        ]);

        await world.undo(added).expect(200);
        const after = await world
          .call("get", `/quests/${quest.slug}`)
          .expect(200);
        expect(after.body.paths).toEqual(quest.paths);
        expect(await linesOf(conversation.slug)).toEqual([]);
      });

      it("puts each further outcome under the same first line", async () => {
        const conversation = await emptyConversation();
        const quest = await questWithPath(conversation.id);
        await changeFlow(quest.slug, {
          newOutcomes: [outcome("agrees")],
        }).expect(200);

        const second = await changeFlow(quest.slug, {
          newOutcomes: [outcome("refuses", clientId("lineunused"))],
        }).expect(200);

        expect(pathsOf(second.body)).toEqual([
          [null, "agrees", null],
          [null, "refuses", null],
          [ON, "", PEACE],
        ]);
        expect(
          (await linesOf(conversation.slug)).map((line: string[]) => [
            line[1],
            line[2],
          ]),
        ).toEqual([
          [null, "LINE"],
          [FIRST, "REPLY"],
          [clientId("replyagrees"), "ENDING"],
          [FIRST, "REPLY"],
          [clientId("replyrefuses"), "ENDING"],
        ]);

        await world.undo(second).expect(200);
        expect(await linesOf(conversation.slug)).toHaveLength(3);
      });

      it("refuses one, and changes nothing, once the author wrote other lines", async () => {
        const conversation = await emptyConversation();
        const quest = await questWithPath(conversation.id);
        await world
          .call("patch", `/conversations/${conversation.slug}/lines`, {
            lines: [{ id: HELLO, kind: "LINE", text: "Hello." }],
          })
          .expect(200);
        const history = await historyCount();

        const res = await changeFlow(quest.slug, {
          newOutcomes: [outcome("agrees")],
          deletePathIds: [ON],
        }).expect(409);

        expect(res.body.message).toBe(
          "This conversation has other lines now. Open it to choose where the outcome goes.",
        );
        expect(await historyCount()).toBe(history);
        const now = await world
          .call("get", `/quests/${quest.slug}`)
          .expect(200);
        expect(now.body.paths).toEqual(quest.paths);
        expect(now.body.nodes[0].conversation).toMatchObject({
          takesOutcomes: false,
          openLineId: HELLO,
        });
      });

      it("refuses one that reuses a saved line's id, and changes nothing", async () => {
        const conversation = await emptyConversation();
        const quest = await questWithPath(conversation.id);
        await changeFlow(quest.slug, {
          newOutcomes: [outcome("agrees")],
        }).expect(200);
        const saved = await linesOf(conversation.slug);
        const history = await historyCount();

        for (const reused of [
          { replyId: clientId("replyagrees") },
          { id: clientId("endagrees") },
        ]) {
          await changeFlow(quest.slug, {
            newOutcomes: [{ ...outcome("refuses"), ...reused }],
          }).expect(400);
        }

        expect(await linesOf(conversation.slug)).toEqual(saved);
        expect(await historyCount()).toBe(history);
      });

      it("refuses one for a card without a conversation", async () => {
        const quest = await questWithPath((await emptyConversation()).id);
        await changeFlow(quest.slug, {
          newOutcomes: [{ ...outcome("agrees"), nodeId: PEACE }],
        }).expect(400);
      });
    });

    it("orders speakers by their first line and endings as they are read", async () => {
      const [ada, bo] = [
        await world.entity("CHARACTER", "Ada"),
        await world.entity("CHARACTER", "Bo"),
      ];
      const conversation = await createConversation(bo.id);
      // The reply that refuses now comes first, though its id comes last.
      const after = clientId("lineafter");
      await world
        .call("patch", `/conversations/${conversation.slug}/lines`, {
          lines: [
            {
              id: after,
              kind: "LINE",
              parentId: YES,
              text: "Good.",
              speakerId: ada.id,
            },
            { id: AGREES, parentId: after },
            { id: NO, sortOrder: -1 },
          ],
        })
        .expect(200);
      const quest = await createQuest("Relay");
      const other = clientId("cardother");

      const res = await changeFlow(quest.slug, {
        nodes: [TALK, other].map((id) => ({
          id,
          kind: "CONVERSATION",
          conversationId: conversation.id,
        })),
      }).expect(200);

      const names = (speakers: { name: string }[]) =>
        speakers.map((speaker) => speaker.name);
      expect(
        res.body.nodes.map(
          (node: { conversation: { speakers: { name: string }[] } }) =>
            names(node.conversation.speakers),
        ),
      ).toEqual([
        ["Bo", "Ada"],
        ["Bo", "Ada"],
      ]);
      expect(
        res.body.paths.map((path: { label: string }) => path.label),
      ).toEqual(["Refuses", "Agrees", "Refuses", "Agrees"]);
      const list = await world.call("get", "/conversations").expect(200);
      expect(names(list.body[0].speakers)).toEqual(["Bo", "Ada"]);
      expect(list.body[0].lineCount).toBe(6);
    });

    describe("while a conversation is being deleted", () => {
      const addCard = (slug: string, conversationId: string) =>
        changeFlow(slug, {
          nodes: [{ id: TALK, kind: "CONVERSATION", conversationId }],
        }).then((res) => res);

      it("refuses a card for it once it is gone", async () => {
        const { id } = await createConversation();
        const quest = await createQuest("Relay");
        const deleting = await heldTransaction(prisma, async (tx) => {
          await lockRecord(tx, {
            projectId: world.projectId,
            model: "Conversation",
            targetId: id,
          });
          await tx.conversation.delete({ where: { id } });
        });

        const adding = addCard(quest.slug, id);
        await sessionsWait(prisma);
        await deleting.commit();

        const res = await adding;
        expect([res.status, res.body.message]).toEqual([
          400,
          `conversationId "${id}" is not a conversation in this world.`,
        ]);
      });

      it("refuses to bring back a card for it once it is gone", async () => {
        const { id } = await createConversation();
        const quest = await createQuest("Relay");
        await addCard(quest.slug, id);
        const removed = await changeFlow(quest.slug, {
          deleteNodeIds: [TALK],
        }).expect(200);
        const deleting = await heldTransaction(prisma, async (tx) => {
          await lockRecord(tx, {
            projectId: world.projectId,
            model: "Conversation",
            targetId: id,
          });
          await tx.conversation.delete({ where: { id } });
        });

        const undoing = world.undo(removed).then((res) => res);
        await sessionsWait(prisma);
        await deleting.commit();

        const res = await undoing;
        expect([res.status, res.body.message]).toEqual([
          409,
          expect.stringContaining("Meeting"),
        ]);
      });

      it("keeps it when a card for it was being added first", async () => {
        const conversation = await createConversation();
        const quest = await createQuest("Relay");
        const editing = await heldTransaction(prisma, (tx) =>
          lockRecord(tx, {
            projectId: world.projectId,
            model: "Quest",
            targetId: quest.id,
          }),
        );

        const adding = addCard(quest.slug, conversation.id);
        await sessionsWait(prisma);
        const deleting = world
          .call("delete", `/conversations/${conversation.slug}`)
          .then((res) => res);
        // Without the conversation's lock the deletion doesn't wait.
        await Promise.race([deleting, sessionsWait(prisma, 2)]);
        await editing.commit();

        expect([(await adding).status, (await deleting).status]).toEqual([
          200, 409,
        ]);
      });
    });

    it("refuses to delete a conversation that quests use, and names them", async () => {
      const conversation = await createConversation();
      for (const [name, id] of [
        ["Relay", TALK],
        ["Market", clientId("cardmarket")],
      ] as const) {
        const quest = await createQuest(name);
        await changeFlow(quest.slug, {
          nodes: [
            { id, kind: "CONVERSATION", conversationId: conversation.id },
          ],
        }).expect(200);
      }

      const res = await world
        .call("delete", `/conversations/${conversation.slug}`)
        .expect(409);

      expect(res.body.message).toBe(
        'This conversation is used by "Market", "Relay". Remove it from those quests first.',
      );
    });

    it("lists every phrase with the cards, options, and lines that use it", async () => {
      const conversation = await createConversation();
      const quest = await createQuest("Relay");
      await changeFlow(quest.slug, {
        nodes: [
          {
            id: ARRIVE,
            kind: "STEP",
            title: "Arrive",
            makesTrue: ["is ANGRY"],
          },
          { id: DECIDE, kind: "CHOICE", title: "Decide" },
        ],
        paths: [
          {
            id: SPARE,
            fromNodeId: DECIDE,
            label: "Light it",
            onlyIf: ["has the lamp"],
          },
        ],
      }).expect(200);

      const res = await world.call("get", "/quests/phrases").expect(200);

      const inQuest = {
        kind: "quest",
        id: quest.id,
        name: "Relay",
        slug: "relay",
      };
      const inConversation = {
        kind: "conversation",
        id: conversation.id,
        name: "Meeting the keeper",
        slug: "meeting-the-keeper",
      };
      expect(res.body).toEqual([
        {
          text: "Has the lamp",
          madeTrueBy: [
            { ...inConversation, part: { id: AGREES, text: "Agrees" } },
          ],
          neededBy: [{ ...inQuest, part: { id: SPARE, text: "Light it" } }],
        },
        {
          text: "Is angry",
          madeTrueBy: [{ ...inQuest, part: { id: ARRIVE, text: "Arrive" } }],
          neededBy: [
            { ...inConversation, part: { id: REFUSES, text: "Refuses" } },
          ],
        },
      ]);
    });
  });

  describe("who sees quests", () => {
    it("gives a player only the open part of the quests shown to them", async () => {
      const mira = await world.entity("CHARACTER", "Mira");
      const harbor = await world.entity("LOCATION", "Harbor");
      await createQuest("The Betrayal");
      const quest = await createQuest("Relay", {
        summary: "Carry the lamp.",
        notes: "Mira is lying.",
        giverId: mira.id,
        locationId: harbor.id,
        reward: "500 gold",
        recommendedLevel: "3-5",
        shownToPlayers: true,
      });
      await changeFlow(quest.slug, FLOW).expect(200);
      const player = await world.join("PLAYER", "Tess");
      const shown = {
        id: quest.id,
        name: "Relay",
        slug: "relay",
        summary: "Carry the lamp.",
        status: "PLANNED",
        reward: "500 gold",
        giver: {
          id: mira.id,
          name: "Mira",
          slug: "mira",
          imageUrl: null,
          imageCrop: null,
        },
      };

      const list = await world.as(player, "get", "/quests").expect(200);
      expect(list.body).toEqual([shown]);
      const one = await world.as(player, "get", "/quests/relay").expect(200);
      expect(one.body).toEqual(shown);
    });

    it("leaves out a giver the player can't see", async () => {
      const mira = await world.entity("CHARACTER", "Mira", { secret: true });
      await createQuest("Relay", { giverId: mira.id, shownToPlayers: true });
      const player = await world.join("PLAYER", "Tess");

      const res = await world.as(player, "get", "/quests/relay").expect(200);

      expect(res.body.giver).toBeNull();
    });

    it("answers a player asking for a hidden quest as for a missing one", async () => {
      await createQuest("The Betrayal");
      const player = await world.join("PLAYER", "Tess");

      const hidden = await world
        .as(player, "get", "/quests/the-betrayal")
        .expect(404);
      const missing = await world
        .as(player, "get", "/quests/no-such-quest")
        .expect(404);

      expect(hidden.body).toEqual({
        ...missing.body,
        ...("path" in missing.body && { path: hidden.body.path }),
        ...("timestamp" in missing.body && {
          timestamp: hidden.body.timestamp,
        }),
      });
    });

    it.each([
      ["get", "/quests/phrases"],
      ["get", "/conversations"],
      ["get", "/conversations/talk"],
      ["post", "/quests"],
      ["patch", "/quests/relay"],
      ["patch", "/quests/relay/flow"],
      ["delete", "/quests/relay"],
      ["post", "/conversations"],
      ["patch", "/conversations/talk"],
      ["patch", "/conversations/talk/lines"],
      ["delete", "/conversations/talk"],
    ] as const)("refuses a player's %s %s", async (method, path) => {
      await createQuest("Relay", { shownToPlayers: true });
      await world.call("post", "/conversations", { name: "Talk" }).expect(201);
      const player = await world.join("PLAYER", "Tess");

      await world.as(player, method, path, { name: "Mine" }).expect(403);
    });
  });

  it("refuses to write quests and conversations in a Story world", async () => {
    await createQuest("Relay");
    await world.call("post", "/conversations", { name: "Talk" }).expect(201);
    await prisma.project.update({
      where: { id: world.projectId },
      data: { kind: "STORY" },
    });

    for (const [method, path] of [
      ["post", "/quests"],
      ["patch", "/quests/relay"],
      ["patch", "/quests/relay/flow"],
      ["delete", "/quests/relay"],
      ["post", "/conversations"],
      ["patch", "/conversations/talk"],
      ["patch", "/conversations/talk/lines"],
      ["delete", "/conversations/talk"],
    ] as const) {
      const body = path.endsWith("/flow") || path.endsWith("/lines");
      const res = await world
        .call(method, path, body ? {} : { name: "New name" })
        .expect(400);
      expect(res.body.message).toBe(
        "A Story world has no quests or conversations. Change the world to a tabletop game or a video game to use them.",
      );
    }
  });

  it("answers 404 on every quest and conversation route while quests are off", async () => {
    await createQuest("Relay");
    process.env.QUESTS_ENABLED = "false";
    try {
      await world.call("get", "/quests").expect(404);
      await world.call("get", "/quests/relay").expect(404);
      await world.call("post", "/quests", { name: "New" }).expect(404);
      await world.call("get", "/conversations").expect(404);
    } finally {
      process.env.QUESTS_ENABLED = "true";
    }
  });
});
