import type {
  PlayerQuest,
  Quest,
  QuestNode,
  QuestPath,
  QuestPoint,
  QuestSummary,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { factUsesSelect, usesView } from "../story-facts/fact-uses";
import {
  conversationOutlines,
  type ConversationOutline,
} from "./conversation-outlines";
import {
  entityRef,
  entityRefSelect,
  inWorld,
  scopedRefSelect,
} from "./linked-records";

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

/** Read its rows with withinWorld. */
export const questSelect = {
  ...questSummarySelect,
  projectId: true,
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
      factUses: factUsesSelect,
      location: { select: scopedRefSelect },
      timelineEvent: { select: { id: true, name: true, projectId: true } },
      characters: {
        orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
        select: { entity: { select: entityRefSelect } },
      },
      conversation: { select: { id: true, name: true, slug: true } },
    },
  },
  paths: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      fromNodeId: true,
      toNodeId: true,
      label: true,
      factUses: factUsesSelect,
      sortOrder: true,
      endingLineId: true,
      points: true,
    },
  },
} satisfies Prisma.QuestSelect;

/** A quest whose cards show only records of its own world. */
export type QuestRow = ReturnType<typeof withinWorld>;

export function withinWorld({
  projectId,
  nodes,
  ...quest
}: Prisma.QuestGetPayload<{ select: typeof questSelect }>) {
  return {
    ...quest,
    nodes: nodes.map((node) => ({
      ...node,
      location: inWorld(projectId, node.location),
      timelineEvent: inWorld(projectId, node.timelineEvent),
    })),
  };
}

type Outlines = ReadonlyMap<string, ConversationOutline>;

function questNode(
  row: QuestRow["nodes"][number],
  outlines: Outlines,
): QuestNode {
  const { conversation, location, characters, factUses, ...node } = row;
  const { outcomes, makesTrue } = usesView(factUses);
  const outline = conversation && outlines.get(conversation.id);
  return {
    ...node,
    outcomes,
    makesTrue,
    title: conversation?.name ?? node.title,
    location: entityRef(location),
    characters: characters.map(({ entity }) => entityRef(entity)),
    conversation: conversation && {
      ...conversation,
      speakers: outline?.speakers ?? [],
      takesOutcomes: outline?.paths?.takesOutcomes ?? false,
      openLineId: outline?.paths?.openLineId ?? null,
    },
  };
}

/** The points of a path as the API and the database keep them. */
export function pathPoints(stored: Prisma.JsonValue): QuestPoint[] {
  // Only written from checked points (see QuestPointDto).
  return (stored as unknown as QuestPoint[] | null) ?? [];
}

/**
 * What leaves a card. A conversation card has one path per ending of its
 * conversation, in the order the endings are read, with the text and
 * conditions of the ending's line; one that was never connected has no row.
 * A row whose ending is gone is left out. The path without an ending, for a
 * conversation that ends any other way, comes last. It is always listed while
 * the conversation has no endings, so the card can lead somewhere.
 */
export function pathsFrom(
  node: QuestRow["nodes"][number],
  rows: QuestRow["paths"],
  outlines: Outlines,
): QuestPath[] {
  const stored = rows
    .filter((path) => path.fromNodeId === node.id)
    .map(({ factUses, points, ...path }) => ({
      ...path,
      ...usesView(factUses),
      points: pathPoints(points),
    }));
  if (!node.conversation) return stored;
  const endings = (
    outlines.get(node.conversation.id)?.paths?.endings ?? []
  ).map((ending, index) => {
    const row = stored.find((path) => path.endingLineId === ending.id);
    return {
      id: row?.id ?? null,
      fromNodeId: node.id,
      toNodeId: row?.toNodeId ?? null,
      label: ending.text,
      conditions: ending.conditions,
      outcomes: ending.outcomes,
      onlyIf: ending.onlyIf,
      makesTrue: ending.makesTrue,
      sortOrder: index,
      endingLineId: ending.id,
      points: row?.points ?? [],
    };
  });
  const otherwise = stored.find((path) => path.endingLineId === null);
  if (!otherwise && endings.length > 0) return endings;
  return [
    ...endings,
    {
      id: otherwise?.id ?? null,
      fromNodeId: node.id,
      toNodeId: otherwise?.toNodeId ?? null,
      label: "",
      conditions: [],
      outcomes: [],
      onlyIf: [],
      makesTrue: [],
      sortOrder: endings.length,
      endingLineId: null,
      points: otherwise?.points ?? [],
    },
  ];
}

export async function questView(
  db: Tx,
  projectId: string,
  row: QuestRow,
): Promise<Quest> {
  const { notes, nodes, paths, ...summaryRow } = row;
  const [summary] = await questSummaries(db, [summaryRow]);
  const outlines = await conversationOutlines(
    db,
    projectId,
    nodes.flatMap((node) => node.conversation?.id ?? []),
    { paths: true },
  );
  return {
    ...summary!,
    notes,
    nodes: nodes.map((node) => questNode(node, outlines)),
    paths: nodes.flatMap((node) => pathsFrom(node, paths, outlines)),
  };
}
