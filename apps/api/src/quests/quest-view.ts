import type {
  PlayerQuest,
  Quest,
  QuestEntityRef,
  QuestNode,
  QuestPath,
  QuestSummary,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { inReadingOrder } from "./line-rules";
import { entityRef, entityRefSelect } from "./linked-records";

/** Everything about a quest that its players may read. */
export const playerQuestSelect = {
  id: true,
  name: true,
  slug: true,
  summary: true,
  status: true,
  reward: true,
  giver: { select: entityRefSelect },
} satisfies Prisma.QuestSelect;

export function playerQuest(
  row: Prisma.QuestGetPayload<{ select: typeof playerQuestSelect }>,
): PlayerQuest {
  return { ...row, giver: entityRef(row.giver) };
}

export const questSummarySelect = {
  ...playerQuestSelect,
  recommendedLevel: true,
  shownToPlayers: true,
  updatedAt: true,
  location: { select: entityRefSelect },
  chapter: {
    select: {
      id: true,
      title: true,
      work: { select: { title: true, slug: true } },
    },
  },
} satisfies Prisma.QuestSelect;

/** Quests with how many cards each has. */
export async function questSummaries(
  db: Tx,
  rows: Prisma.QuestGetPayload<{ select: typeof questSummarySelect }>[],
): Promise<QuestSummary[]> {
  const counts = await db.questNode.groupBy({
    by: ["questId", "kind"],
    where: { questId: { in: rows.map((row) => row.id) } },
    _count: true,
  });
  const cardsOf = (questId: string, endings: boolean) =>
    counts
      .filter(
        (count) =>
          count.questId === questId && (count.kind === "ENDING") === endings,
      )
      .reduce((total, count) => total + count._count, 0);
  return rows.map(({ chapter, location, updatedAt, ...row }) => ({
    ...row,
    giver: entityRef(row.giver),
    location: entityRef(location),
    part: chapter && {
      chapterId: chapter.id,
      title: chapter.title,
      workTitle: chapter.work.title,
      workSlug: chapter.work.slug,
    },
    stepCount: cardsOf(row.id, false),
    endingCount: cardsOf(row.id, true),
    updatedAt: updatedAt.toISOString(),
  }));
}

export const questSelect = {
  ...questSummarySelect,
  notes: true,
  nodes: {
    orderBy: [{ y: "asc" }, { x: "asc" }, { id: "asc" }],
    select: {
      id: true,
      kind: true,
      title: true,
      description: true,
      x: true,
      y: true,
      makesTrue: true,
      location: { select: entityRefSelect },
      timelineEvent: { select: { id: true, name: true } },
      characters: {
        orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
        select: { entity: { select: entityRefSelect } },
      },
      conversation: {
        select: {
          id: true,
          name: true,
          slug: true,
          lines: {
            select: {
              id: true,
              parentId: true,
              sortOrder: true,
              kind: true,
              text: true,
              onlyIf: true,
              makesTrue: true,
              speaker: { select: entityRefSelect },
            },
          },
        },
      },
    },
  },
  paths: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      fromNodeId: true,
      toNodeId: true,
      label: true,
      onlyIf: true,
      makesTrue: true,
      sortOrder: true,
      endingLineId: true,
    },
  },
} satisfies Prisma.QuestSelect;

type QuestRow = Prisma.QuestGetPayload<{ select: typeof questSelect }>;

/** Who speaks in lines given in reading order, each once, by first line. */
export function speakersOf(
  lines: readonly { speaker: Parameters<typeof entityRef>[0] }[],
): QuestEntityRef[] {
  const speakers = new Map<string, QuestEntityRef>();
  for (const { speaker } of lines) {
    if (speaker && !speakers.has(speaker.id)) {
      speakers.set(speaker.id, entityRef(speaker));
    }
  }
  return [...speakers.values()];
}

function questNode(row: QuestRow["nodes"][number]): QuestNode {
  const { conversation, location, characters, ...node } = row;
  return {
    ...node,
    title: conversation?.name ?? node.title,
    location: entityRef(location),
    characters: characters.map(({ entity }) => entityRef(entity)),
    conversation: conversation && {
      id: conversation.id,
      name: conversation.name,
      slug: conversation.slug,
      speakers: speakersOf(inReadingOrder(conversation.lines)),
    },
  };
}

/**
 * What leaves a card. A conversation card has one path per ending of its
 * conversation, in the order the endings are read, with the text and
 * conditions of the ending's line; one that was never connected has no row.
 * A row whose ending is gone is left out.
 */
function pathsFrom(
  node: QuestRow["nodes"][number],
  rows: QuestRow["paths"],
): QuestPath[] {
  const stored = rows.filter((path) => path.fromNodeId === node.id);
  if (!node.conversation) return stored;
  return inReadingOrder(node.conversation.lines)
    .filter((line) => line.kind === "ENDING")
    .map((ending, index) => {
      const row = stored.find((path) => path.endingLineId === ending.id);
      return {
        id: row?.id ?? null,
        fromNodeId: node.id,
        toNodeId: row?.toNodeId ?? null,
        label: ending.text,
        onlyIf: ending.onlyIf,
        makesTrue: ending.makesTrue,
        sortOrder: index,
        endingLineId: ending.id,
      };
    });
}

export async function questView(db: Tx, row: QuestRow): Promise<Quest> {
  const { notes, nodes, paths, ...summaryRow } = row;
  const [summary] = await questSummaries(db, [summaryRow]);
  return {
    ...summary!,
    notes,
    nodes: nodes.map(questNode),
    paths: nodes.flatMap((node) => pathsFrom(node, paths)),
  };
}
