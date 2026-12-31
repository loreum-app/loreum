import type {
  Quest,
  QuestEntityRef,
  QuestNode,
  QuestNodeKind,
  QuestPath,
  StoryCondition,
  StoryFact,
  StoryFactRef,
  StoryOutcome,
} from "@loreum/types";

export function entityRef(id: string, name: string): QuestEntityRef {
  return { id, name, slug: id, imageUrl: null, imageCrop: null };
}

export const FENN = entityRef("odo-fenn", "Odo Fenn");
export const SABLE = entityRef("sable-orr", "Sable Orr");
export const RELAY_NINE = entityRef("relay-nine", "Relay Nine");

/** A yes/no fact, whose id is its name. */
export const yesNo = (name: string): StoryFactRef => ({
  id: name,
  name,
  type: "BOOLEAN",
  startValue: false,
});

export const APPROVAL: StoryFactRef = {
  id: "approval",
  name: "Approval",
  type: "NUMBER",
  startValue: 0,
};

/** The condition that a yes/no fact is true. */
export const holds = (name: string): StoryCondition => ({
  fact: yesNo(name),
  operator: "EQUALS",
  value: true,
});

/** The outcome that a yes/no fact becomes true. */
export const makes = (name: string): StoryOutcome => ({
  fact: yesNo(name),
  operator: "SET",
  value: true,
});

/** A fact as the world's list has it. */
export const listedFact = (
  fact: StoryFactRef,
  uses: Partial<Pick<StoryFact, "checkedBy" | "changedBy">> = {},
): StoryFact => ({
  ...fact,
  description: null,
  checkedBy: [],
  changedBy: [],
  updatedAt: "2026-12-23T00:00:00.000Z",
  ...uses,
});

export function card(
  id: string,
  kind: QuestNodeKind,
  title: string,
  at: { x: number; y: number } = { x: 0, y: 0 },
  more: Partial<QuestNode> = {},
): QuestNode {
  return {
    id,
    kind,
    title,
    description: null,
    ...at,
    location: null,
    characters: [],
    timelineEvent: null,
    conversation: null,
    outcomes: [],
    ...more,
  };
}

export function path(
  id: string | null,
  fromNodeId: string,
  toNodeId: string | null,
  more: Partial<QuestPath> = {},
): QuestPath {
  return {
    id,
    fromNodeId,
    toNodeId,
    label: "",
    conditions: [],
    outcomes: [],
    sortOrder: 0,
    endingLineId: null,
    points: [],
    ...more,
  };
}

export function questOf(
  nodes: QuestNode[],
  paths: QuestPath[],
  more: Partial<Quest> = {},
): Quest {
  return {
    id: "quest-quiet-relay",
    name: "The Quiet Relay",
    slug: "the-quiet-relay",
    summary: null,
    status: "PLANNED",
    giver: null,
    reward: null,
    location: null,
    recommendedLevel: null,
    shownToPlayers: false,
    part: null,
    stepCount: nodes.filter((node) => node.kind !== "ENDING").length,
    endingCount: nodes.filter((node) => node.kind === "ENDING").length,
    updatedAt: "2026-12-23T00:00:00.000Z",
    notes: null,
    nodes,
    paths,
    ...more,
  };
}

/** The quest in the approved design, with one path that leads nowhere yet. */
export function quietRelay(): Quest {
  return questOf(
    [
      card(
        "fenn",
        "CONVERSATION",
        "Fenn asks for help",
        { x: 0, y: 112 },
        {
          conversation: {
            id: "talk-fenn",
            name: "Fenn asks for help",
            slug: "fenn-asks-for-help",
            speakers: [FENN],
            takesOutcomes: false,
            openLineId: null,
          },
        },
      ),
      card(
        "fly",
        "STEP",
        "Fly to Relay Nine",
        { x: 280, y: 88 },
        {
          description:
            "The station is dark and its beacon has been cut by hand.",
          location: RELAY_NINE,
        },
      ),
      card(
        "refused",
        "ENDING",
        "Job refused",
        { x: 280, y: 386 },
        { description: "Fenn sends his nephew. He doesn’t come back." },
      ),
      card(
        "airlock",
        "CHOICE",
        "The airlock is sealed",
        { x: 560, y: 88 },
        {
          description: "Someone inside is watching the party on a camera.",
          location: RELAY_NINE,
          characters: [SABLE],
        },
      ),
      card(
        "board",
        "STEP",
        "Board in the dark",
        { x: 840, y: 0 },
        {
          description: "Three guards, no gravity, and forty minutes of air.",
          location: RELAY_NINE,
          characters: [
            entityRef("guard-1", "Ilse"),
            entityRef("guard-2", "Marrow"),
            entityRef("guard-3", "Tamsin"),
          ],
        },
      ),
      card(
        "sable",
        "CONVERSATION",
        "Sable on the channel",
        { x: 840, y: 288 },
        {
          conversation: {
            id: "talk-sable",
            name: "Sable on the channel",
            slug: "sable-on-the-channel",
            speakers: [SABLE],
            takesOutcomes: false,
            openLineId: "line-threat",
          },
        },
      ),
      card(
        "restored",
        "ENDING",
        "Relay restored",
        { x: 1120, y: 126 },
        { description: "The Reach can hear itself again." },
      ),
      card(
        "escapes",
        "ENDING",
        "Sable escapes",
        { x: 1120, y: 386 },
        { description: "She takes the port’s call logs with her." },
      ),
    ],
    [
      path("p-takes", "fenn", "fly", {
        label: "Takes the job",
        endingLineId: "line-takes",
        outcomes: [makes("The party has Sable’s cipher")],
      }),
      path("p-double", "fenn", "fly", {
        label: "Asks for double pay",
        conditions: [holds("Persuasion 14 or higher")],
        sortOrder: 1,
        endingLineId: "line-double",
      }),
      path("p-walks", "fenn", "refused", {
        label: "Walks away",
        sortOrder: 2,
        endingLineId: "line-walks",
      }),
      path("p-fly", "fly", "airlock"),
      path("p-cut", "airlock", "board", { label: "Cut the power" }),
      path("p-answer", "airlock", "sable", {
        label: "Answer the signal",
        conditions: [holds("The party has Sable’s cipher")],
        sortOrder: 1,
      }),
      path("p-board", "board", "restored"),
      path("p-gives", "sable", "restored", {
        label: "Gives up the relay",
        endingLineId: "line-gives",
      }),
      path("p-runs", "sable", "escapes", {
        label: "Runs",
        sortOrder: 1,
        endingLineId: "line-runs",
      }),
      path(null, "sable", null, {
        label: "Offers a deal",
        sortOrder: 2,
        endingLineId: "line-deal",
      }),
    ],
    {
      summary:
        "A relay station has gone silent and Fenn wants it kept off the record.",
      giver: FENN,
      location: RELAY_NINE,
    },
  );
}
