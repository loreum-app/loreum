import { describe, expect, it } from "vitest";
import { CLIENT_ID_PATTERN } from "@loreum/types";
import {
  addCard,
  addOption,
  addOutcome,
  bend,
  applyFlowChange,
  connect,
  conversationRows,
  deadEnds,
  freePosition,
  moveCards,
  newClientId,
  nextDeadEnd,
  onlyPath,
  pathRows,
  reorderOptions,
  tidyCards,
  type FlowLookups,
} from "./flow";
import {
  card,
  FENN,
  path,
  questOf,
  quietRelay,
  RELAY_NINE,
  SABLE,
  yesNo,
} from "./test-fixtures";

const lookups: FlowLookups = {
  factOf: yesNo,
  entities: new Map([FENN, SABLE, RELAY_NINE].map((e) => [e.id, e])),
  events: new Map([["event-1", { id: "event-1", name: "The relay fails" }]]),
  conversations: new Map([
    [
      "talk-guard",
      {
        id: "talk-guard",
        name: "The guard at the door",
        slug: "the-guard-at-the-door",
        speakers: [SABLE],
        takesOutcomes: true,
        openLineId: null,
      },
    ],
  ]),
};

const apply = (
  quest: ReturnType<typeof quietRelay>,
  change: Parameters<typeof applyFlowChange>[1],
) => applyFlowChange(quest, change, lookups);

const rowOf = (
  quest: ReturnType<typeof quietRelay>,
  nodeId: string,
  key: string,
) => pathRows(quest, nodeId).find((row) => row.key === key)!;

describe("new ids", () => {
  it("have the form the API accepts and differ each time", () => {
    const ids = Array.from({ length: 50 }, newClientId);
    expect(ids.filter((id) => !CLIENT_ID_PATTERN.test(id))).toEqual([]);
    expect(new Set(ids).size).toBe(50);
  });
});

describe("the paths a card shows", () => {
  it("gives a step without a saved path one row that leads nowhere", () => {
    const quest = questOf([card("a", "STEP", "Look around")], []);
    expect(pathRows(quest, "a")).toEqual([
      {
        key: "next",
        nodeId: "a",
        pathId: null,
        endingLineId: null,
        label: "",
        conditions: [],
        outcomes: [],
        toNodeId: null,
        points: [],
      },
    ]);
  });

  it("lists a choice's options in the author's order", () => {
    const quest = questOf(
      [card("a", "CHOICE", "Which door?")],
      [
        path("left", "a", null, { label: "Left", sortOrder: 5 }),
        path("right", "a", null, { label: "Right", sortOrder: 2 }),
      ],
    );
    expect(pathRows(quest, "a").map((row) => row.label)).toEqual([
      "Right",
      "Left",
    ]);
  });

  it("gives a conversation without endings one path, which can be connected", () => {
    const quest = questOf(
      [card("a", "CONVERSATION", "Small talk"), card("b", "STEP", "Leave")],
      [path(null, "a", null)],
    );
    const [row, ...others] = pathRows(quest, "a");
    expect(others).toEqual([]);
    expect(onlyPath([row!])).toBe(row);
    expect(row).toMatchObject({ key: "next", label: "", toNodeId: null });

    const connected = apply(quest, connect(row!, "b"));
    expect(pathRows(connected, "a").map((r) => [r.key, r.toNodeId])).toEqual([
      ["next", "b"],
    ]);
    expect(connected.paths).toHaveLength(1);
  });

  it("shows where a conversation leads any other way after its endings, once it leads somewhere", () => {
    const ending = path(null, "a", null, {
      label: "Agrees",
      endingLineId: "agrees",
    });
    const labels = (toNodeId: string | null) => {
      const quest = questOf(
        [card("a", "CONVERSATION", "Talk"), card("b", "STEP", "Leave")],
        [ending, path("other", "a", toNodeId, { sortOrder: 1 })],
      );
      return pathRows(quest, "a").map((row) => row.label);
    };
    expect(labels("b")).toEqual(["Agrees", "Any other way"]);
    expect(labels(null)).toEqual(["Agrees"]);
  });

  it("lets the panel connect any other way beside endings before it leads somewhere", () => {
    const quest = questOf(
      [card("a", "CONVERSATION", "Talk"), card("b", "STEP", "Leave")],
      [path(null, "a", null, { label: "Agrees", endingLineId: "agrees" })],
    );
    const rows = conversationRows(quest, "a");
    expect(rows.map((row) => row.label)).toEqual(["Agrees", "Any other way"]);

    const connected = apply(quest, connect(rows[1]!, "b"));
    expect(pathRows(connected, "a").map((r) => [r.label, r.toNodeId])).toEqual([
      ["Agrees", null],
      ["Any other way", "b"],
    ]);
  });

  it("gives an ending none", () => {
    expect(pathRows(quietRelay(), "restored")).toEqual([]);
  });
});

describe("connecting", () => {
  it("points an existing path at another card", () => {
    const quest = quietRelay();
    expect(connect(rowOf(quest, "airlock", "p-cut"), "restored")).toEqual({
      paths: [{ id: "p-cut", toNodeId: "restored" }],
    });
  });

  it("creates a path for a conversation's ending that was never connected", () => {
    const quest = quietRelay();
    const change = connect(rowOf(quest, "sable", "line-deal"), "escapes");
    expect(change).toEqual({
      paths: [
        {
          id: expect.stringMatching(CLIENT_ID_PATTERN),
          fromNodeId: "sable",
          toNodeId: "escapes",
          endingLineId: "line-deal",
        },
      ],
    });

    const connected = apply(quest, change);
    expect(rowOf(connected, "sable", "line-deal")).toMatchObject({
      pathId: change.paths![0]!.id,
      label: "Offers a deal",
      toNodeId: "escapes",
    });
    expect(connected.paths).toHaveLength(quest.paths.length);
  });

  it("creates a step's first path", () => {
    const quest = questOf(
      [card("a", "STEP", "One"), card("b", "STEP", "Two")],
      [],
    );
    const connected = apply(quest, connect(pathRows(quest, "a")[0]!, "b"));
    expect(pathRows(connected, "a").map((row) => row.toNodeId)).toEqual(["b"]);
  });
});

describe("adding a card", () => {
  it("creates a choice with two options in one change", () => {
    const { change, nodeId } = addCard({ kind: "CHOICE", x: 10.6, y: 20.2 });
    const quest = apply(questOf([], []), change);
    expect(quest.nodes).toEqual([
      card(nodeId, "CHOICE", "New choice", { x: 11, y: 20 }),
    ]);
    expect(pathRows(quest, nodeId).map((row) => row.label)).toEqual([
      "First choice",
      "Second choice",
    ]);
    expect(quest.stepCount).toBe(1);
  });

  it("connects the path it was added from in the same change", () => {
    const quest = quietRelay();
    const { change, nodeId } = addCard({
      kind: "ENDING",
      x: 0,
      y: 0,
      from: rowOf(quest, "sable", "line-deal"),
    });
    const added = apply(quest, change);
    expect(rowOf(added, "sable", "line-deal").toNodeId).toBe(nodeId);
    expect(added.endingCount).toBe(4);
  });

  it("shows a conversation card with its conversation's name and speakers", () => {
    const { change, nodeId } = addCard({
      kind: "CONVERSATION",
      x: 0,
      y: 0,
      conversationId: "talk-guard",
    });
    const added = apply(questOf([], []), change).nodes[0]!;
    expect(added).toEqual(
      card(
        nodeId,
        "CONVERSATION",
        "The guard at the door",
        { x: 0, y: 0 },
        { conversation: lookups.conversations.get("talk-guard") },
      ),
    );
  });

  it("is placed below cards that already take the place", () => {
    const quest = questOf(
      [card("a", "STEP", "One"), card("b", "STEP", "Two", { x: 0, y: 160 })],
      [],
    );
    const at = freePosition(quest, { x: 20, y: 10 });
    expect(at.x).toBe(20);
    expect(at.y).toBeGreaterThan(220);
    expect(freePosition(quest, { x: 900, y: 10 })).toEqual({ x: 900, y: 10 });
  });
});

describe("changing a card", () => {
  it("fills in the names of the records it links to", () => {
    const quest = apply(quietRelay(), {
      nodes: [
        {
          id: "restored",
          title: "Relay online",
          locationId: "relay-nine",
          characterIds: ["odo-fenn", "sable-orr"],
          timelineEventId: "event-1",
        },
      ],
    });
    expect(quest.nodes.find((n) => n.id === "restored")).toMatchObject({
      title: "Relay online",
      description: "The Reach can hear itself again.",
      location: RELAY_NINE,
      characters: [FENN, SABLE],
      timelineEvent: { id: "event-1", name: "The relay fails" },
    });
  });

  it("clears a link sent as null", () => {
    const quest = apply(quietRelay(), {
      nodes: [{ id: "fly", locationId: null }],
    });
    expect(quest.nodes.find((n) => n.id === "fly")!.location).toBeNull();
  });
});

describe("deleting a card", () => {
  it("removes its own paths and leaves paths that led to it leading nowhere", () => {
    const quest = apply(quietRelay(), { deleteNodeIds: ["airlock"] });
    expect(quest.nodes.map((n) => n.id)).not.toContain("airlock");
    expect(quest.paths.filter((p) => p.fromNodeId === "airlock")).toEqual([]);
    expect(rowOf(quest, "fly", "next").toNodeId).toBeNull();
    expect(quest.stepCount).toBe(4);
  });
});

describe("adding an outcome to a conversation", () => {
  const talk = {
    conversation: {
      id: "talk",
      name: "Talk to Johnny",
      slug: "talk-to-johnny",
      speakers: [],
      takesOutcomes: true,
      openLineId: null,
    },
  };
  const talkCard = (id: string) =>
    card(id, "CONVERSATION", "Talk to Johnny", undefined, talk);
  const shown = (quest: ReturnType<typeof quietRelay>, nodeId: string) =>
    pathRows(quest, nodeId).map((row) => [row.label, row.toNodeId]);

  it("gives the first outcome the path the card already had", () => {
    const quest = questOf(
      [talkCard("a"), card("b", "CHOICE", "Decide")],
      [path("plain", "a", "b")],
    );
    const { change, endingLineId } = addOutcome(quest, "a", "Agrees");
    expect(change).toEqual({
      newOutcomes: [
        {
          id: endingLineId,
          nodeId: "a",
          name: "Agrees",
          replyId: expect.stringMatching(CLIENT_ID_PATTERN),
          firstLineId: expect.stringMatching(CLIENT_ID_PATTERN),
        },
      ],
      paths: [
        {
          id: expect.stringMatching(CLIENT_ID_PATTERN),
          fromNodeId: "a",
          toNodeId: "b",
          endingLineId,
        },
      ],
      deletePathIds: ["plain"],
    });

    const first = apply(quest, change);
    expect(shown(first, "a")).toEqual([["Agrees", "b"]]);
    const second = apply(first, addOutcome(first, "a", "Refuses").change);
    expect(shown(second, "a")).toEqual([
      ["Agrees", "b"],
      ["Refuses", null],
    ]);
  });

  it("adds it to every card of the conversation, and each keeps its own path", () => {
    const quest = questOf(
      [talkCard("a"), talkCard("again"), card("b", "STEP", "Leave")],
      [path(null, "a", null), path("plain", "again", "b")],
    );
    const added = apply(quest, addOutcome(quest, "a", "Agrees").change);
    expect(shown(added, "a")).toEqual([["Agrees", null]]);
    expect(shown(added, "again")).toEqual([["Agrees", "b"]]);
  });
});

describe("options", () => {
  it("adds one after the last", () => {
    const quest = quietRelay();
    const { change, pathId } = addOption(quest, "airlock");
    expect(change).toEqual({
      paths: [
        {
          id: pathId,
          fromNodeId: "airlock",
          toNodeId: null,
          label: "New choice",
          sortOrder: 2,
        },
      ],
    });
  });

  it("saves only the options whose place changed", () => {
    const quest = questOf(
      [card("a", "CHOICE", "Which?")],
      ["one", "two", "three"].map((id, sortOrder) =>
        path(id, "a", null, { label: id, sortOrder }),
      ),
    );
    expect(reorderOptions(quest, "a", "three", "two")).toEqual({
      paths: [
        { id: "three", sortOrder: 1 },
        { id: "two", sortOrder: 2 },
      ],
    });
    expect(reorderOptions(quest, "a", "two", "two")).toBeNull();
  });
});

describe("moving cards", () => {
  it("sends every moved card in one change, in whole pixels", () => {
    expect(
      moveCards(quietRelay(), [
        { id: "fenn", x: 40.4, y: 112 },
        { id: "fly", x: 280, y: 88.2 },
        { id: "board", x: 850.7, y: -12.6 },
      ]),
    ).toEqual({
      nodes: [
        { id: "fenn", x: 40, y: 112 },
        { id: "board", x: 851, y: -13 },
      ],
    });
  });

  it("sends nothing when no card moved", () => {
    expect(moveCards(quietRelay(), [{ id: "fenn", x: 0, y: 112 }])).toBeNull();
  });
});

describe("the points of a line", () => {
  const POINTS = [{ x: 100, y: 300 }];
  const bent = questOf(
    [
      card("a", "STEP", "Arrive", { x: 0, y: 0 }),
      card("b", "STEP", "Leave", { x: 300, y: 0 }),
      card("c", "STEP", "Rest", { x: 600, y: 0 }),
    ],
    [path("ab", "a", "b", { points: POINTS }), path("bc", "b", "c")],
  );

  it("are saved in whole pixels", () => {
    const row = pathRows(bent, "b")[0]!;
    expect(bend(row, [{ x: 10.4, y: 9.6 }])).toEqual({
      paths: [{ id: "bc", points: [{ x: 10, y: 10 }] }],
    });
  });

  it("stay when one end moves or leads elsewhere, and go when the line does", () => {
    const pointsOf = (change: Parameters<typeof apply>[1]) =>
      apply(bent, change).paths[0]!.points;
    expect(pointsOf(moveCards(bent, [{ id: "a", x: 50, y: 0 }])!)).toEqual(
      POINTS,
    );
    const row = pathRows(bent, "a")[0]!;
    expect(pointsOf(connect(row, "c"))).toEqual(POINTS);
    expect(pointsOf(connect(row, null))).toEqual([]);
    expect(pointsOf({ deleteNodeIds: ["b"] })).toEqual([]);
  });

  it("move with both of the line's cards", () => {
    expect(
      moveCards(bent, [
        { id: "a", x: 20, y: 30 },
        { id: "b", x: 320, y: 30 },
      ]),
    ).toEqual({
      nodes: [
        { id: "a", x: 20, y: 30 },
        { id: "b", x: 320, y: 30 },
      ],
      paths: [{ id: "ab", points: [{ x: 120, y: 330 }] }],
    });
  });

  it("are removed when the cards are tidied up", () => {
    const places = new Map(bent.nodes.map(({ id, x, y }) => [id, { x, y }]));
    expect(tidyCards(bent, places)).toEqual({
      paths: [{ id: "ab", points: [] }],
    });
    expect(tidyCards(apply(bent, tidyCards(bent, places)!), places)).toBeNull();
  });
});

describe("paths that lead nowhere yet", () => {
  it("are found on every kind of card, from left to right", () => {
    const quest = apply(quietRelay(), { deleteNodeIds: ["refused", "board"] });
    expect(deadEnds(quest).map((row) => [row.nodeId, row.label])).toEqual([
      ["fenn", "Walks away"],
      ["airlock", "Cut the power"],
      ["sable", "Offers a deal"],
    ]);
  });

  it("are visited in turn, starting over after the last", () => {
    const quest = apply(quietRelay(), { deleteNodeIds: ["refused"] });
    const [walks, deal] = deadEnds(quest);
    expect(nextDeadEnd(quest, null)).toEqual(walks);
    expect(nextDeadEnd(quest, walks!)).toEqual(deal);
    expect(nextDeadEnd(quest, deal!)).toEqual(walks);
  });

  it("continue from the selected card when its path leads somewhere", () => {
    const quest = apply(quietRelay(), { deleteNodeIds: ["refused"] });
    expect(nextDeadEnd(quest, { nodeId: "airlock", key: "p-cut" })).toEqual(
      deadEnds(quest)[1],
    );
  });

  it("are none once every path is connected", () => {
    const quest = quietRelay();
    const connected = apply(
      quest,
      connect(rowOf(quest, "sable", "line-deal"), "escapes"),
    );
    expect(deadEnds(connected)).toEqual([]);
    expect(nextDeadEnd(connected, null)).toBeNull();
  });
});
