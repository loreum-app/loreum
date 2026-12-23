import { describe, expect, it } from "vitest";
import type { QuestFlowChange } from "@loreum/types";
import { applyFlowChange, type Flow } from "./flow-rules";

const ARRIVE = "arrivearrivearrivearrive";
const DECIDE = "decidedecidedecidedecide";
const TALK = "talktalktalktalktalktalk";
const PEACE = "peacepeacepeacepeacepeace";
const NEW_ID = "newnewnewnewnewnewnewnew";
const OTHER_NEW_ID = "othernewothernewothernew";

const KEEPER = "conversation-keeper";
const SMUGGLER = "conversation-smuggler";
const AGREES = "ending-agrees";
const REFUSES = "ending-refuses";
const SELLS = "ending-sells";
const ENDINGS = new Map([
  [KEEPER, new Set([AGREES, REFUSES])],
  [SMUGGLER, new Set([SELLS])],
]);

const card = {
  description: null,
  x: 0,
  y: 0,
  locationId: null,
  timelineEventId: null,
  conversationId: null,
  makesTrue: [],
  characterIds: [],
};
const path = {
  toNodeId: null,
  label: "",
  onlyIf: [],
  makesTrue: [],
  sortOrder: 0,
  endingLineId: null,
};

/** Arrive leads to Decide, whose one option leads to Peace; Talk is apart. */
const FLOW: Flow = {
  nodes: [
    { ...card, id: ARRIVE, kind: "STEP", title: "Arrive" },
    { ...card, id: DECIDE, kind: "CHOICE", title: "Decide" },
    {
      ...card,
      id: TALK,
      kind: "CONVERSATION",
      title: "",
      conversationId: KEEPER,
    },
    { ...card, id: PEACE, kind: "ENDING", title: "Peace" },
  ],
  paths: [
    { ...path, id: "arrive-decide", fromNodeId: ARRIVE, toNodeId: DECIDE },
    {
      ...path,
      id: "spare",
      fromNodeId: DECIDE,
      toNodeId: PEACE,
      label: "Spare them",
    },
    {
      ...path,
      id: "talk-agrees",
      fromNodeId: TALK,
      toNodeId: PEACE,
      endingLineId: AGREES,
    },
  ],
};

const apply = (change: QuestFlowChange) =>
  applyFlowChange(FLOW, change, ENDINGS);

describe("changing a quest's flowchart", () => {
  it("leads incoming paths nowhere and drops outgoing ones when a card is deleted", () => {
    const flow = apply({ deleteNodeIds: [DECIDE] });

    expect(flow.nodes.map((node) => node.id)).toEqual([ARRIVE, TALK, PEACE]);
    expect(flow.paths).toEqual([
      { ...FLOW.paths[0], toNodeId: null },
      FLOW.paths[2],
    ]);
  });

  it("ignores the deletion of a card or path that is already gone", () => {
    expect(
      apply({ deleteNodeIds: [NEW_ID], deletePathIds: [OTHER_NEW_ID] }),
    ).toEqual(FLOW);
  });

  it("changes only the fields sent for an existing card", () => {
    const flow = apply({ nodes: [{ id: ARRIVE, x: 40, y: 80 }] });

    expect(flow.nodes[0]).toEqual({ ...FLOW.nodes[0], x: 40, y: 80 });
  });

  it("puts a new option after the choice's others", () => {
    const flow = apply({
      paths: [{ id: NEW_ID, fromNodeId: DECIDE, label: " Betray them " }],
    });

    expect(flow.paths.at(-1)).toEqual({
      ...path,
      id: NEW_ID,
      fromNodeId: DECIDE,
      label: "Betray them",
      sortOrder: 1,
    });
  });

  it("lets a path lead back to an earlier card", () => {
    const flow = apply({
      paths: [{ id: "spare", toNodeId: ARRIVE }],
    });

    expect(flow.paths[1]).toEqual({ ...FLOW.paths[1], toNodeId: ARRIVE });
  });

  it("trims phrases and drops empty ones and repeats that differ only in case", () => {
    const flow = apply({
      nodes: [
        {
          id: ARRIVE,
          makesTrue: [" Has the key ", "has the KEY", "  ", "Door is open"],
        },
      ],
    });

    expect(flow.nodes[0]!.makesTrue).toEqual(["Has the key", "Door is open"]);
  });

  it("drops the paths of a card's earlier conversation when it gets another", () => {
    const flow = apply({ nodes: [{ id: TALK, conversationId: SMUGGLER }] });

    expect(flow.paths).toEqual([FLOW.paths[0], FLOW.paths[1]]);
  });

  it("keeps where a card leads when it ends any other way, whatever its conversation", () => {
    const otherwise = {
      ...path,
      id: NEW_ID,
      fromNodeId: TALK,
      toNodeId: PEACE,
      sortOrder: 1,
    };
    const flow = applyFlowChange(
      { ...FLOW, paths: [...FLOW.paths, otherwise] },
      { nodes: [{ id: TALK, conversationId: SMUGGLER }] },
      ENDINGS,
    );

    expect(flow.paths).toEqual([FLOW.paths[0], FLOW.paths[1], otherwise]);
  });

  it("refuses a second path for when a conversation ends any other way", () => {
    expect(() =>
      apply({
        paths: [
          { id: NEW_ID, fromNodeId: TALK },
          { id: OTHER_NEW_ID, fromNodeId: TALK },
        ],
      }),
    ).toThrow("already has a path for when it ends any other way.");
  });

  it("keeps a path whose ending was deleted from its conversation", () => {
    const flow = applyFlowChange(
      FLOW,
      { nodes: [{ id: ARRIVE, title: "Land" }] },
      new Map([[KEEPER, new Set<string>()]]),
    );

    expect(flow.paths).toEqual(FLOW.paths);
  });

  it.each<[string, QuestFlowChange, string]>([
    [
      "a second path from a step",
      { paths: [{ id: NEW_ID, fromNodeId: ARRIVE }] },
      'The step "Arrive" can have only one path. Use a choice for several.',
    ],
    [
      "a path from an ending",
      { paths: [{ id: NEW_ID, fromNodeId: PEACE }] },
      'The ending "Peace" can\'t have paths.',
    ],
    [
      "an option without a label",
      { paths: [{ id: NEW_ID, fromNodeId: DECIDE, label: "  " }] },
      'The choice "Decide" has an option without a label.',
    ],
    [
      "a label on a step's path",
      { paths: [{ id: "arrive-decide", label: "Go on" }] },
      'The path "arrive-decide" leaves a step, so it has no label or conditions.',
    ],
    [
      "conditions on a conversation card's path",
      { paths: [{ id: "talk-agrees", onlyIf: ["Has the key"] }] },
      'The path "talk-agrees" leaves a conversation card, so its label and conditions are set on the ending\'s line.',
    ],
    [
      "a path that continues another conversation's ending",
      { paths: [{ id: NEW_ID, fromNodeId: TALK, endingLineId: SELLS }] },
      `The path "${NEW_ID}" leaves a conversation card, so an endingLineId must be an ending of that conversation.`,
    ],
    [
      "a second path for the same ending",
      { paths: [{ id: NEW_ID, fromNodeId: TALK, endingLineId: AGREES }] },
      `The ending "${AGREES}" already has a path from this card. Change that path.`,
    ],
    [
      "an ending line on a choice's option",
      {
        paths: [
          {
            id: NEW_ID,
            fromNodeId: DECIDE,
            label: "Talk",
            endingLineId: AGREES,
          },
        ],
      },
      `The path "${NEW_ID}" has an endingLineId, which only paths from a conversation card have.`,
    ],
    [
      "a path to a card the quest doesn't have",
      { paths: [{ id: "spare", toNodeId: "elsewhere" }] },
      'The path "spare" leads to "elsewhere", which is not a card of this quest.',
    ],
    [
      "a path to a card the same change deletes",
      {
        paths: [{ id: "arrive-decide", toNodeId: PEACE }],
        deleteNodeIds: [PEACE],
      },
      `The path "arrive-decide" leads to "${PEACE}", which is not a card of this quest.`,
    ],
    [
      "moving a path's start",
      { paths: [{ id: "arrive-decide", fromNodeId: DECIDE }] },
      'The path "arrive-decide" can\'t start at another card. Delete it and add a new one.',
    ],
    [
      "another kind for an existing card",
      { nodes: [{ id: ARRIVE, kind: "CHOICE" }] },
      'The step "Arrive" can\'t become a choice; a card keeps its kind.',
    ],
    [
      "a new card without a kind",
      { nodes: [{ id: NEW_ID }] },
      `The new card "${NEW_ID}" needs a kind.`,
    ],
    [
      "a conversation card without a conversation",
      { nodes: [{ id: NEW_ID, kind: "CONVERSATION" }] },
      `The conversation card "${NEW_ID}" needs a conversationId.`,
    ],
    [
      "a conversation on a step",
      { nodes: [{ id: ARRIVE, conversationId: KEEPER }] },
      'The step "Arrive" can\'t have a conversation; only conversation cards do.',
    ],
    [
      "a new card with a badly formed id",
      { nodes: [{ id: "Card-1", kind: "STEP" }] },
      '"Card-1" can\'t be the id of a new card: use 20 to 32 lower-case letters and digits.',
    ],
    [
      "the same card twice",
      { nodes: [{ id: ARRIVE }, { id: ARRIVE }] },
      `The card "${ARRIVE}" is listed twice.`,
    ],
    [
      "a card both changed and deleted",
      { nodes: [{ id: ARRIVE }], deleteNodeIds: [ARRIVE] },
      `The card "${ARRIVE}" is both changed and deleted.`,
    ],
    [
      "more than 20 phrases on a card",
      {
        nodes: [
          {
            id: ARRIVE,
            makesTrue: Array.from({ length: 21 }, (_, i) => `Phrase ${i}`),
          },
        ],
      },
      "A list of conditions holds at most 20 phrases.",
    ],
    [
      "a phrase longer than 200 characters",
      { nodes: [{ id: ARRIVE, makesTrue: ["a".repeat(201)] }] },
      "A condition is at most 200 characters.",
    ],
  ])("refuses %s", (_what, change, message) => {
    expect(() => apply(change)).toThrow(message);
  });

  it("refuses a 301st card", () => {
    const id = (n: number) => `card${String(n).padStart(20, "0")}`;
    const step = (n: number) => ({
      ...card,
      id: id(n),
      kind: "STEP" as const,
      title: `Step ${n}`,
    });
    const full: Flow = {
      nodes: Array.from({ length: 300 }, (_, n) => step(n)),
      paths: [],
    };

    expect(() =>
      applyFlowChange(
        full,
        { nodes: [{ id: id(300), kind: "STEP" }] },
        new Map(),
      ),
    ).toThrow("A quest holds at most 300 cards.");
  });
});
