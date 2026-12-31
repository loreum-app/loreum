import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { omit } from "../common/utils/omit";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { clientId, questWorld, type QuestWorld } from "../test/quest-world";

const ARRIVE = clientId("cardarrive");
const DECIDE = clientId("carddecide");
const TALK = clientId("cardtalk");
const PEACE = clientId("cardpeace");
const HELLO = clientId("linehello");
const AGREE = clientId("lineagree");
const AGREED = clientId("lineagreed");
const AGAIN = clientId("lineagain");
const REPEAT = clientId("linerepeat");

/**
 * Undo of quests and conversations, whose rows refer to each other: paths
 * join cards, a line comes under another, and a jump continues at one.
 */
describe("Undoing changes to quests and conversations (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  let ids: {
    mira: string;
    harbor: string;
    event: string;
    chapter: string;
    work: string;
  };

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

  /** A quest and a conversation that link to one record of each kind. */
  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
    const mira = await world.entity("CHARACTER", "Mira");
    const harbor = await world.entity("LOCATION", "Harbor");
    const event = await world
      .call("post", "/timeline", { name: "Landing", date: "1200" })
      .expect(201);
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
    ids = {
      mira: mira.id,
      harbor: harbor.id,
      event: event.body.id,
      chapter: chapter.body.id,
      work: work.body.slug,
    };

    const conversation = await world
      .call("post", "/conversations", { name: "The Keeper" })
      .expect(201);
    await world
      .call("patch", "/conversations/the-keeper/lines", {
        lines: [
          { id: HELLO, kind: "LINE", text: "Hello.", speakerId: mira.id },
          { id: AGREE, kind: "REPLY", parentId: HELLO, text: "Agreed." },
          { id: AGREED, kind: "ENDING", parentId: AGREE, text: "Agrees" },
          { id: AGAIN, kind: "REPLY", parentId: HELLO, text: "Say it again." },
          { id: REPEAT, kind: "JUMP", parentId: AGAIN, goesToId: HELLO },
        ],
      })
      .expect(200);
    await world
      .call("post", "/quests", {
        name: "Relay",
        giverId: mira.id,
        locationId: harbor.id,
        chapterId: ids.chapter,
      })
      .expect(201);
    await world
      .call("patch", "/quests/relay/flow", {
        nodes: [
          {
            id: ARRIVE,
            kind: "STEP",
            title: "Arrive",
            locationId: harbor.id,
            timelineEventId: ids.event,
            characterIds: [mira.id],
            makesTrue: ["At the harbor"],
          },
          { id: DECIDE, kind: "CHOICE", title: "Decide", y: 200 },
          {
            id: TALK,
            kind: "CONVERSATION",
            conversationId: conversation.body.id,
            y: 400,
          },
          { id: PEACE, kind: "ENDING", title: "Peace", y: 600 },
        ],
        paths: [
          { id: clientId("pathon"), fromNodeId: ARRIVE, toNodeId: DECIDE },
          {
            id: clientId("pathback"),
            fromNodeId: DECIDE,
            toNodeId: ARRIVE,
            label: "Go back",
          },
          {
            id: clientId("pathtalk"),
            fromNodeId: DECIDE,
            toNodeId: TALK,
            label: "Talk",
            onlyIf: ["At the harbor"],
          },
          {
            id: clientId("pathpeace"),
            fromNodeId: TALK,
            toNodeId: PEACE,
            endingLineId: AGREED,
          },
        ],
      })
      .expect(200);
  });

  /** A record as its page reads it; a restore may change when it was edited. */
  async function read(path: string) {
    const res = await world.call("get", path).expect(200);
    return omit(res.body as Record<string, unknown>, "updatedAt");
  }

  async function latestSummary() {
    const res = await world.call("get", "/history").expect(200);
    return res.body.entries[0].summary as string;
  }

  const both = async () => [
    await read("/quests/relay"),
    await read("/conversations/the-keeper"),
  ];

  it("restores a deleted quest with its whole flowchart", async () => {
    const before = await read("/quests/relay");
    const deleted = await world.call("delete", "/quests/relay").expect(204);

    await world.undo(deleted).expect(200);

    expect(await read("/quests/relay")).toEqual(before);
  });

  it("restores a deleted conversation with its replies and jumps", async () => {
    await world
      .call("patch", "/quests/relay/flow", { deleteNodeIds: [TALK] })
      .expect(200);
    const before = await read("/conversations/the-keeper");
    const deleted = await world
      .call("delete", "/conversations/the-keeper")
      .expect(204);

    await world.undo(deleted).expect(200);

    expect(await read("/conversations/the-keeper")).toEqual(before);
  });

  it.each([
    ["deleting a card that paths lead to", { deleteNodeIds: [DECIDE] }],
    [
      "adding a card and leading an earlier path to it",
      {
        nodes: [{ id: clientId("cardnew"), kind: "STEP", title: "New" }],
        paths: [
          { id: clientId("pathon"), toNodeId: clientId("cardnew") },
          {
            id: clientId("pathnew"),
            fromNodeId: clientId("cardnew"),
            toNodeId: DECIDE,
          },
        ],
      },
    ],
    [
      "moving cards and changing what they link to",
      {
        nodes: [
          { id: ARRIVE, x: 500, characterIds: [], locationId: null },
          { id: PEACE, x: 500 },
        ],
      },
    ],
  ])(
    "restores the flowchart exactly after %s, and again after the change is made and undone a second time",
    async (_what, change) => {
      const before = await read("/quests/relay");

      const changeAndUndo = async () => {
        const changed = await world
          .call("patch", "/quests/relay/flow", change)
          .expect(200);
        await world.undo(changed).expect(200);
        return read("/quests/relay");
      };

      expect(await changeAndUndo()).toEqual(before);
      expect(await changeAndUndo()).toEqual(before);
    },
  );

  it("restores deleted lines with everything under them and the jumps to them", async () => {
    const before = await both();
    const changed = await world
      .call("patch", "/conversations/the-keeper/lines", {
        lines: [{ id: clientId("linenew"), kind: "LINE", text: "Go away." }],
        deleteLineIds: [HELLO],
      })
      .expect(200);
    expect(changed.body.lineCount).toBe(1);

    await world.undo(changed).expect(200);

    expect(await both()).toEqual(before);
  });

  it.each([
    ["the character", () => "/entities/mira"],
    ["the place", () => "/entities/harbor"],
    ["the event", () => `/timeline/${ids.event}`],
    ["the part of a work", () => `/storyboard/chapters/${ids.chapter}`],
    ["the whole work", () => `/storyboard/works/${ids.work}`],
  ])(
    "links quests and lines to %s again when its deletion is undone",
    async (_what, path) => {
      const before = await both();
      const deleted = await world.call("delete", path()).expect(204);
      expect(await both()).not.toEqual(before);

      const entry =
        deleted.headers["loreum-history-entry"] ??
        (
          await prisma.ledgerEntry.findFirstOrThrow({
            where: { projectId: world.projectId, operation: "DELETE" },
          })
        ).id;
      await world.call("post", `/history/${entry}/undo`).expect(200);

      expect(await both()).toEqual(before);
    },
  );

  it("puts back a quest's earlier name and the links to it", async () => {
    await world.entity("CHARACTER", "Orrin", {
      description: "Knows of [[Relay]].",
    });
    const renamed = await world
      .call("patch", "/quests/relay", { name: "The Quiet Relay" })
      .expect(200);
    expect((await read("/entities/orrin")).description).toBe(
      "Knows of [[The Quiet Relay]].",
    );

    await world.undo(renamed).expect(200);

    expect((await read("/entities/orrin")).description).toBe(
      "Knows of [[Relay]].",
    );
    expect((await read("/quests/relay")).name).toBe("Relay");
  });

  it("refuses to undo a conversation's creation while a quest uses it", async () => {
    const created = await prisma.ledgerEntry.findFirstOrThrow({
      where: { targetModel: "Conversation", operation: "CREATE" },
    });

    await world.call("post", `/history/${created.id}/undo`).expect(409);

    expect((await read("/conversations/the-keeper")).lineCount).toBe(5);
  });

  describe("an id that another record has used since", () => {
    const REUSED = clientId("reused");
    const flow = (slug: string, change: object) =>
      world.call("patch", `/quests/${slug}/flow`, change).expect(200);
    const lines = (slug: string, change: object) =>
      world.call("patch", `/conversations/${slug}/lines`, change).expect(200);

    async function refusesUndoOf(
      deleted: { headers: Record<string, string> },
      what: string,
      otherPath: string,
    ) {
      const other = await read(otherPath);
      const res = await world.undo(deleted).expect(409);
      expect(res.body.message).toBe(
        `This change can't be undone: another ${what} now has the same id. Delete it first.`,
      );
      expect(await read(otherPath)).toEqual(other);
    }

    it("refuses to bring a deleted card back over another quest's card", async () => {
      await world.call("post", "/quests", { name: "Market" }).expect(201);
      const card = { id: REUSED, kind: "STEP", title: "Rest" };
      await flow("relay", { nodes: [card] });
      const deleted = await flow("relay", { deleteNodeIds: [REUSED] });
      await flow("market", { nodes: [{ ...card, title: "Haggle" }] });

      await refusesUndoOf(deleted, "quest card", "/quests/market");
    });

    it("refuses to bring a deleted path back over another quest's path", async () => {
      await world.call("post", "/quests", { name: "Market" }).expect(201);
      await flow("relay", {
        paths: [{ id: REUSED, fromNodeId: DECIDE, label: "Wait" }],
      });
      const deleted = await flow("relay", { deletePathIds: [REUSED] });
      const stall = clientId("cardstall");
      await flow("market", {
        nodes: [{ id: stall, kind: "CHOICE", title: "Stall" }],
        paths: [{ id: REUSED, fromNodeId: stall, label: "Buy" }],
      });

      await refusesUndoOf(deleted, "quest path", "/quests/market");
    });

    it("refuses to bring a deleted line back over another conversation's line", async () => {
      await world.call("post", "/conversations", { name: "Stall" }).expect(201);
      const line = { id: REUSED, kind: "LINE", text: "Wait." };
      await lines("the-keeper", { lines: [line] });
      const deleted = await lines("the-keeper", { deleteLineIds: [REUSED] });
      await lines("stall", { lines: [{ ...line, text: "Buy!" }] });

      await refusesUndoOf(deleted, "conversation line", "/conversations/stall");
    });
  });

  it("restores a line that was moved under a new one, with what follows it", async () => {
    const before = await both();
    const NEW = clientId("linenew");
    const changed = await world
      .call("patch", "/conversations/the-keeper/lines", {
        lines: [
          { id: NEW, kind: "LINE", text: "Wait." },
          { id: HELLO, parentId: NEW, text: "Hello again." },
        ],
      })
      .expect(200);

    await world.undo(changed).expect(200);

    expect(await both()).toEqual(before);
  });

  it("restores a path that another took the place of", async () => {
    const before = await read("/quests/relay");
    const changed = await world
      .call("patch", "/quests/relay/flow", {
        deletePathIds: [clientId("pathpeace")],
        paths: [
          {
            id: clientId("pathother"),
            fromNodeId: TALK,
            toNodeId: ARRIVE,
            endingLineId: AGREED,
          },
        ],
      })
      .expect(200);

    await world.undo(changed).expect(200);

    expect(await read("/quests/relay")).toEqual(before);
  });

  describe("what an entry stores", () => {
    const LONG = `${"The lamp is out. ".repeat(20)}[[Mira]] knows why.`;

    async function stored(res: { headers: Record<string, string> }) {
      return prisma.ledgerEntry.findUniqueOrThrow({
        where: { id: res.headers["loreum-history-entry"] },
      });
    }

    it("keeps only the changed card of a quest, and no description in the views", async () => {
      await world
        .call("patch", "/quests/relay/flow", {
          nodes: [
            { id: ARRIVE, description: LONG },
            { id: PEACE, description: LONG },
          ],
        })
        .expect(200);
      const entry = await stored(
        await world
          .call("patch", "/quests/relay/flow", {
            nodes: [{ id: ARRIVE, description: `${LONG} Ask.` }],
          })
          .expect(200),
      );

      const views = [entry.beforeData, entry.afterData] as {
        cards: string[];
        cardDescriptions: string[];
      }[];
      expect(views.map((view) => view.cards)).toEqual([
        ["Arrive (Step)"],
        ["Arrive (Step)"],
      ]);
      expect(views[0]!.cardDescriptions).toEqual([
        expect.stringMatching(/^[\w-]{16}\[\[Mira\]\]$/),
      ]);
      const restore = entry.restoreData as { rows: Record<string, unknown[]> };
      expect(restore.rows.questNode).toEqual([
        expect.objectContaining({ id: ARRIVE, description: LONG }),
      ]);
      expect(restore.rows).not.toHaveProperty("questPath");
    });

    it("keeps only the changed line of a conversation, and only its start in the views", async () => {
      const entry = await stored(
        await world
          .call("patch", "/conversations/the-keeper/lines", {
            lines: [{ id: AGREE, text: LONG }],
          })
          .expect(200),
      );

      expect(entry.beforeData).toMatchObject({ lines: ["Reply: Agreed."] });
      expect(entry.afterData).toMatchObject({
        lines: [`Reply: ${LONG.slice(0, 100)}…`],
      });
      const restore = entry.restoreData as { rows: Record<string, unknown[]> };
      expect(restore.rows.conversationLine).toEqual([
        expect.objectContaining({ id: AGREE, text: "Agreed." }),
      ]);
    });

    it("keeps what a deleted character was to quests apart from what 0.13 restores", async () => {
      await world.call("delete", "/entities/mira").expect(204);
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { targetId: ids.mira, operation: "DELETE" },
      });

      const restore = entry.restoreData as {
        cascade: object;
        pointers: { table: string }[];
        questLinks: { cascade: object; pointers: { table: string }[] };
      };
      expect(Object.keys(restore.cascade)).not.toContain("questNodeCharacter");
      expect(restore.pointers.map(({ table }) => table)).toEqual([]);
      expect(restore.questLinks).toEqual({
        cascade: {
          questNodeCharacter: [expect.objectContaining({ nodeId: ARRIVE })],
        },
        pointers: [
          expect.objectContaining({ table: "quest", field: "giverId" }),
          expect.objectContaining({ table: "conversationLine", keys: [HELLO] }),
        ],
      });
    });

    it.each([
      ["an update that keeps the format", { synopsis: "A storm." }, false],
      ["an update that changes the format", { format: "CAMPAIGN" }, true],
    ])(
      "stores a work's format for %s only if the undo needs it",
      async (_what, body, storesFormat) => {
        await world
          .call("patch", `/storyboard/works/${ids.work}`, body)
          .expect(200);
        const entry = await prisma.ledgerEntry.findFirstOrThrow({
          where: { targetModel: "Work", operation: "UPDATE" },
        });

        const { fromView, rows } = entry.restoreData as {
          fromView: { work: string[] };
          rows: { work: object[] };
        };
        expect(
          fromView.work.includes("format") || "format" in rows.work[0]!,
        ).toBe(storesFormat);

        await world.call("post", `/history/${entry.id}/undo`).expect(200);
        const work = await prisma.work.findFirstOrThrow();
        expect([work.format, work.synopsis]).toEqual(["NOVEL", null]);
      },
    );
  });

  describe("in the history", () => {
    it.each<[string, string, object, string]>([
      [
        "showing a quest",
        "/quests/relay",
        { shownToPlayers: true },
        "Showed it to players",
      ],
      [
        "moving a card",
        "/quests/relay/flow",
        { nodes: [{ id: ARRIVE, x: 40 }] },
        "Moved cards",
      ],
      [
        "bending a line",
        "/quests/relay/flow",
        { paths: [{ id: clientId("pathtalk"), points: [{ x: 9, y: 90 }] }] },
        "Bent a line",
      ],
      [
        "changing a card's characters",
        "/quests/relay/flow",
        { nodes: [{ id: ARRIVE, characterIds: [] }] },
        "Changed what a card links to",
      ],
      [
        "changing an option's conditions",
        "/quests/relay/flow",
        { paths: [{ id: clientId("pathtalk"), onlyIf: [] }] },
        "Changed conditions",
      ],
      [
        "changing how a line is said",
        "/conversations/the-keeper/lines",
        { lines: [{ id: HELLO, direction: "softly" }] },
        "Changed how a line is said",
      ],
      [
        "changing a card's description",
        "/quests/relay/flow",
        { nodes: [{ id: ARRIVE, description: "Wet and cold." }] },
        "Changed a card's description",
      ],
      [
        "deleting an option",
        "/quests/relay/flow",
        { deletePathIds: [clientId("pathtalk")] },
        "Removed path Talk (Decide to The Keeper)",
      ],
      [
        "rewriting a line that a jump continues at",
        "/conversations/the-keeper/lines",
        { lines: [{ id: HELLO, text: "Halt." }] },
        "Added line Mira: Halt. and removed line Mira: Hello.",
      ],
    ])("describes %s", async (_what, path, body, summary) => {
      await world.call("patch", path, body).expect(200);

      expect(await latestSummary()).toBe(summary);
    });

    it("describes a change past the start of a long line", async () => {
      const text = "The lamp is out. ".repeat(20);
      for (const end of ["", "Ask."]) {
        await world
          .call("patch", "/conversations/the-keeper/lines", {
            lines: [{ id: HELLO, text: text + end }],
          })
          .expect(200);
      }

      expect(await latestSummary()).toBe("Changed a line");
    });

    it("names the card that was added and the quest that was deleted", async () => {
      await world
        .call("patch", "/quests/relay/flow", {
          nodes: [{ id: clientId("cardnew"), kind: "STEP", title: "Rest" }],
        })
        .expect(200);
      const added = await latestSummary();
      await world.call("delete", "/quests/relay").expect(204);

      expect(added).toContain("Rest (Step)");
      expect(await latestSummary()).toBe("Deleted quest Relay");
    });
  });
});
