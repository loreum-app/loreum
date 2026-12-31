import type {
  Conversation,
  ConversationLine,
  ConversationLineKind,
  Quest,
  QuestEntityRef,
  QuestNode,
  QuestPath,
} from "@loreum/types";

import { holds, makes } from "./test-fixtures";

/* The approved design's conversation and quest, for tests. */

export const FENN: QuestEntityRef = {
  id: "fenn",
  name: "Odo Fenn",
  slug: "odo-fenn",
  imageUrl: null,
  imageCrop: null,
};
export const SABLE: QuestEntityRef = {
  id: "sable",
  name: "Sable Orr",
  slug: "sable-orr",
  imageUrl: null,
  imageCrop: null,
};

export function lineFixture(
  kind: ConversationLineKind,
  id: string,
  parentId: string | null,
  text = "",
  fields: Partial<ConversationLine> = {},
): ConversationLine {
  return {
    id,
    kind,
    parentId,
    text,
    sortOrder: 0,
    speaker: kind === "LINE" ? FENN : null,
    direction: null,
    conditions: [],
    outcomes: [],
    goesToId: null,
    difficulty: null,
    outcome: null,
    ...fields,
  };
}

export const FENN_LINES: ConversationLine[] = [
  lineFixture(
    "LINE",
    "relay",
    null,
    "Relay Nine stopped answering two days ago. I need a crew that won’t ask why I haven’t told the port.",
  ),
  lineFixture("REPLY", "ask", "relay", "What do you think happened?"),
  lineFixture(
    "LINE",
    "sable-line",
    "ask",
    "Sable Orr happened. She used to run that station. Take her cipher, it’s old, but she’s sentimental.",
    {
      direction: "lowering his voice",
      outcomes: [makes("The party has Sable’s cipher")],
    },
  ),
  lineFixture("JUMP", "back", "sable-line", "", { goesToId: "relay" }),
  lineFixture(
    "REPLY",
    "double",
    "relay",
    "Double the pay and we leave tonight.",
    {
      sortOrder: 1,
      conditions: [holds("Persuasion 14 or higher")],
    },
  ),
  lineFixture(
    "LINE",
    "half",
    "double",
    "Half now. Half when I hear the relay tone.",
    {
      outcomes: [makes("Fenn owes double pay")],
    },
  ),
  lineFixture("ENDING", "asks-double", "half", "Asks for double pay"),
  lineFixture("REPLY", "go", "relay", "We’ll go.", { sortOrder: 2 }),
  lineFixture("LINE", "dock", "go", "Dock four. Stay off the main channel."),
  lineFixture("ENDING", "takes", "dock", "Takes the job"),
  lineFixture("REPLY", "refuse", "relay", "Find someone else.", {
    sortOrder: 3,
  }),
  lineFixture("ENDING", "walks", "refuse", "Walks away"),
];

export function conversationFixture(
  fields: Partial<Conversation> = {},
): Conversation {
  return {
    id: "conversation-1",
    name: "Fenn asks for help",
    slug: "fenn-asks-for-help",
    speakers: [FENN],
    lineCount: FENN_LINES.length,
    quests: [
      { id: "quest-1", name: "The Quiet Relay", slug: "the-quiet-relay" },
    ],
    updatedAt: "2026-12-23T00:00:00.000Z",
    notes: null,
    lines: FENN_LINES,
    ...fields,
  };
}

const card = (
  kind: QuestNode["kind"],
  id: string,
  title: string,
  x: number,
  fields: Partial<QuestNode> = {},
): QuestNode => ({
  id,
  kind,
  title,
  description: null,
  x,
  y: 0,
  location: null,
  characters: [],
  timelineEvent: null,
  conversation: null,
  outcomes: [],
  ...fields,
});

const path = (
  id: string | null,
  fromNodeId: string,
  toNodeId: string | null,
  fields: Partial<QuestPath> = {},
): QuestPath => ({
  id,
  fromNodeId,
  toNodeId,
  label: "",
  conditions: [],
  outcomes: [],
  sortOrder: 0,
  endingLineId: null,
  points: [],
  ...fields,
});

export function questFixture(fields: Partial<Quest> = {}): Quest {
  return {
    id: "quest-1",
    name: "The Quiet Relay",
    slug: "the-quiet-relay",
    summary: null,
    status: "PLANNED",
    giver: FENN,
    reward: null,
    location: null,
    recommendedLevel: null,
    shownToPlayers: false,
    part: null,
    stepCount: 3,
    endingCount: 2,
    updatedAt: "2026-12-23T00:00:00.000Z",
    notes: null,
    nodes: [
      card("CONVERSATION", "talk", "Fenn asks for help", 0, {
        conversation: {
          id: "conversation-1",
          name: "Fenn asks for help",
          slug: "fenn-asks-for-help",
          speakers: [FENN],
          takesOutcomes: false,
          openLineId: null,
        },
      }),
      card("STEP", "fly", "Fly to Relay Nine", 300, {
        description: "The station is dark and its beacon has been cut by hand.",
      }),
      card("CHOICE", "airlock", "The airlock is sealed", 600, {
        description: "Someone inside is watching the party on a camera.",
      }),
      card("ENDING", "restored", "Relay restored", 900),
      card("ENDING", "refused", "Job refused", 300, { y: 300 }),
    ],
    paths: [
      path("p-takes", "talk", "fly", {
        label: "Takes the job",
        endingLineId: "takes",
      }),
      path("p-double", "talk", "fly", {
        label: "Asks for double pay",
        endingLineId: "asks-double",
        sortOrder: 1,
      }),
      path("p-walks", "talk", "refused", {
        label: "Walks away",
        endingLineId: "walks",
        sortOrder: 2,
      }),
      path("p-fly", "fly", "airlock"),
      path("p-cut", "airlock", "restored", { label: "Cut the power" }),
      path("p-signal", "airlock", "restored", {
        label: "Answer the signal",
        sortOrder: 1,
        conditions: [holds("The party has Sable’s cipher")],
      }),
    ],
    ...fields,
  };
}
