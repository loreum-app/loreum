import type {
  Quest,
  QuestEntityRef,
  QuestFlowChange,
  QuestNode,
  QuestNodeInput,
  QuestNodeKind,
  QuestOutcomeInput,
  QuestPath,
  QuestPathInput,
  QuestPoint,
  StoryCondition,
  StoryOutcome,
} from "@loreum/types";
import { factUses, type FactLookup } from "./story-facts";

/*
 * A quest's flowchart: what each card shows, the changes an author can make,
 * and what a change looks like before the API answers. Each action builds one
 * QuestFlowChange, which is saved as one history entry.
 */

/** Width of a card on the flowchart, in pixels at 100% zoom. */
export const CARD_WIDTH = 216;

/** Distance between the left edges of a card and the one it leads to. */
export const COLUMN_STEP = 280;

/** Space left between two cards placed one above the other. */
export const CARD_GAP = 40;

/**
 * The key of the only path a step has, and of a conversation's path for when
 * it ends any other way.
 */
const NEXT_KEY = "next";

/** What a conversation's path for any other way is called beside endings. */
const OTHERWISE = "Any other way";

/** Names one path on the flowchart, whether or not it has been saved. */
export interface PathKey {
  nodeId: string;
  /**
   * "next" for a step, the path's id for a choice's option, and the ending
   * line's id for a conversation, or "next" when it ends any other way. It
   * stays the same when the path is first connected.
   */
  key: string;
}

/** One path as its card shows it, with the point it connects from. */
export interface PathRow extends PathKey {
  /** Null until the path is first connected. */
  pathId: string | null;
  endingLineId: string | null;
  /** Empty for a step, and for a conversation with no endings. */
  label: string;
  conditions: StoryCondition[];
  outcomes: StoryOutcome[];
  toNodeId: string | null;
  /** What its line passes through; empty for one drawn by itself. */
  points: QuestPoint[];
}

/** Records by id, to show their names before the API answers. */
export interface FlowLookups {
  entities: ReadonlyMap<string, QuestEntityRef>;
  events: ReadonlyMap<string, { id: string; name: string }>;
  conversations: ReadonlyMap<string, NonNullable<QuestNode["conversation"]>>;
  factOf: FactLookup;
}

const ID_CHARACTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

/** An id for a new card or path, in the form of CLIENT_ID_PATTERN. */
export function newClientId(): string {
  return Array.from(
    crypto.getRandomValues(new Uint32Array(24)),
    (value) => ID_CHARACTERS[value % ID_CHARACTERS.length],
  ).join("");
}

export function samePath(a: PathKey | null, b: PathKey | null): boolean {
  return a !== null && b !== null && a.nodeId === b.nodeId && a.key === b.key;
}

/** What a card is called when it has no title. */
export function cardTitle(node: Pick<QuestNode, "title">): string {
  return node.title.trim() || "Untitled";
}

/** What a path is called: an option's text, an ending's name, or "Next". */
export function pathLabel(row: Pick<PathRow, "label">): string {
  return row.label.trim() || "Next";
}

function rowFrom(nodeId: string, key: string, path: QuestPath): PathRow {
  return {
    key,
    nodeId,
    pathId: path.id,
    endingLineId: path.endingLineId,
    label: path.label,
    conditions: path.conditions,
    outcomes: path.outcomes,
    toNodeId: path.toNodeId,
    points: path.points,
  };
}

const unsavedNext = (nodeId: string): PathRow => ({
  key: NEXT_KEY,
  nodeId,
  pathId: null,
  endingLineId: null,
  label: "",
  conditions: [],
  outcomes: [],
  toNodeId: null,
  points: [],
});

/**
 * What leaves a conversation: a path per ending, then the one for when it ends
 * any other way, which is the only way on while it has no endings.
 */
function allConversationRows(
  nodeId: string,
  paths: readonly QuestPath[],
): PathRow[] {
  const endings = paths.flatMap((path) =>
    path.endingLineId === null
      ? []
      : [rowFrom(nodeId, path.endingLineId, path)],
  );
  const saved = paths.find((path) => path.endingLineId === null);
  const otherwise = saved
    ? rowFrom(nodeId, NEXT_KEY, saved)
    : unsavedNext(nodeId);
  if (endings.length === 0) return [otherwise];
  return [...endings, { ...otherwise, label: OTHERWISE }];
}

/** Whether a path is a conversation's optional one, beside its endings. */
export const isOtherwise = (row: PathRow) =>
  row.key === NEXT_KEY && row.label === OTHERWISE;

const pathsFrom = (quest: Pick<Quest, "paths">, nodeId: string) =>
  quest.paths
    .filter((path) => path.fromNodeId === nodeId)
    .sort((a, b) => a.sortOrder - b.sortOrder);

/**
 * Every path a conversation's panel can connect. pathRows leaves out the one
 * for any other way beside endings until it leads somewhere.
 */
export const conversationRows = (
  quest: Pick<Quest, "paths">,
  nodeId: string,
): PathRow[] => allConversationRows(nodeId, pathsFrom(quest, nodeId));

/** The paths that leave a card, in the order it shows them. */
export function pathRows(
  quest: Pick<Quest, "nodes" | "paths">,
  nodeId: string,
): PathRow[] {
  const node = quest.nodes.find((n) => n.id === nodeId);
  if (!node) return [];
  const paths = pathsFrom(quest, nodeId);
  switch (node.kind) {
    case "ENDING":
      return [];
    case "STEP": {
      const path = paths[0];
      return [path ? rowFrom(nodeId, NEXT_KEY, path) : unsavedNext(nodeId)];
    }
    case "CHOICE":
      return paths.flatMap((path) =>
        path.id === null ? [] : [rowFrom(nodeId, path.id, path)],
      );
    case "CONVERSATION":
      return allConversationRows(nodeId, paths).filter(
        (row) => !isOtherwise(row) || row.toNodeId !== null,
      );
  }
}

/**
 * The single unnamed path of a step, or of a conversation without endings.
 * Its card shows it beside the title.
 */
export function onlyPath(rows: readonly PathRow[]): PathRow | undefined {
  const [row] = rows;
  return rows.length === 1 && row?.key === NEXT_KEY ? row : undefined;
}

/** Points a path at a card, or at nothing. Creates the path when it is new. */
export function connect(
  row: PathRow,
  toNodeId: string | null,
): QuestFlowChange & { paths: QuestPathInput[] } {
  if (row.pathId !== null) return { paths: [{ id: row.pathId, toNodeId }] };
  return {
    paths: [
      {
        id: newClientId(),
        fromNodeId: row.nodeId,
        toNodeId,
        ...(row.endingLineId !== null && { endingLineId: row.endingLineId }),
        ...(row.points.length > 0 && { points: row.points }),
      },
    ],
  };
}

/** Leads a path's line through points, or by itself when there are none. */
export function bend(
  row: PathRow,
  points: readonly QuestPoint[],
): QuestFlowChange | null {
  if (row.pathId === null) return null;
  return { paths: [{ id: row.pathId, points: points.map(wholePixels) }] };
}

const wholePixels = ({ x, y }: QuestPoint): QuestPoint => ({
  x: Math.round(x),
  y: Math.round(y),
});

const NEW_TITLES: Record<QuestNodeKind, string> = {
  STEP: "New step",
  CHOICE: "New choice",
  CONVERSATION: "",
  ENDING: "New ending",
};

export interface NewCard {
  kind: QuestNodeKind;
  x: number;
  y: number;
  /** The conversation a CONVERSATION card shows. */
  conversationId?: string;
  /** The path to connect to the new card. */
  from?: PathRow;
}

/** A new card. A choice starts with two options, since one is no choice. */
export function addCard({ kind, x, y, conversationId, from }: NewCard): {
  change: QuestFlowChange;
  nodeId: string;
} {
  const nodeId = newClientId();
  const options: QuestPathInput[] =
    kind === "CHOICE"
      ? ["First choice", "Second choice"].map((label, sortOrder) => ({
          id: newClientId(),
          fromNodeId: nodeId,
          toNodeId: null,
          label,
          sortOrder,
        }))
      : [];
  const paths = [...options, ...(from ? connect(from, nodeId).paths : [])];
  return {
    nodeId,
    change: {
      nodes: [
        {
          id: nodeId,
          kind,
          x: Math.round(x),
          y: Math.round(y),
          ...(kind === "CONVERSATION"
            ? { conversationId }
            : { title: NEW_TITLES[kind] }),
        },
      ],
      ...(paths.length > 0 && { paths }),
    },
  };
}

/** A new option at the end of a choice. */
export function addOption(
  quest: Quest,
  nodeId: string,
): { change: QuestFlowChange; pathId: string } {
  const orders = quest.paths
    .filter((path) => path.fromNodeId === nodeId)
    .map((path) => path.sortOrder);
  const pathId = newClientId();
  return {
    pathId,
    change: {
      paths: [
        {
          id: pathId,
          fromNodeId: nodeId,
          toNodeId: null,
          label: "New choice",
          sortOrder: Math.max(-1, ...orders) + 1,
        },
      ],
    },
  };
}

/**
 * A new outcome of a card's conversation, for a conversation that takes one
 * from the card. The first outcome takes over the path the card had, so what
 * was connected stays connected. Other cards of the quest show the same
 * conversation, so theirs change alike.
 */
export function addOutcome(
  quest: Quest,
  nodeId: string,
  name: string,
): { change: QuestFlowChange; endingLineId: string } {
  const endingLineId = newClientId();
  const card = quest.nodes.find((node) => node.id === nodeId);
  const taken = quest.nodes
    .filter((node) => sameConversation(node, card))
    .flatMap((node) => {
      const path = onlyPath(pathRows(quest, node.id));
      return path && path.pathId !== null ? [path] : [];
    });
  const paths = taken.flatMap(
    (path) =>
      connect({ ...path, pathId: null, endingLineId }, path.toNodeId).paths,
  );
  return {
    endingLineId,
    change: {
      newOutcomes: [
        {
          id: endingLineId,
          nodeId,
          name,
          replyId: newClientId(),
          firstLineId: newClientId(),
        },
      ],
      ...(paths.length > 0 && {
        paths,
        deletePathIds: taken.flatMap((path) => path.pathId ?? []),
      }),
    },
  };
}

const sameConversation = (node: QuestNode, other: QuestNode | undefined) =>
  node.conversation !== null &&
  node.conversation.id === other?.conversation?.id;

/** Moves an option to another option's place, or null when nothing moves. */
export function reorderOptions(
  quest: Quest,
  nodeId: string,
  movedId: string,
  targetId: string,
): QuestFlowChange | null {
  const ids = pathRows(quest, nodeId).map((row) => row.key);
  const from = ids.indexOf(movedId);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return null;
  ids.splice(to, 0, ...ids.splice(from, 1));
  const saved = new Map(quest.paths.map((path) => [path.id, path.sortOrder]));
  return {
    paths: ids
      .map((id, sortOrder) => ({ id, sortOrder }))
      .filter(({ id, sortOrder }) => saved.get(id) !== sortOrder),
  };
}

/** The cards whose place changes, in whole pixels. */
function movedCards(
  quest: Quest,
  positions: { id: string; x: number; y: number }[],
) {
  return positions
    .map(({ id, x, y }) => ({ id, ...wholePixels({ x, y }) }))
    .filter(({ id, x, y }) => {
      const node = quest.nodes.find((n) => n.id === id);
      return node !== undefined && (node.x !== x || node.y !== y);
    });
}

/**
 * The points of a line while its cards move. They go along when both cards
 * move the same way, and stay in place otherwise.
 */
export function movedPoints(
  points: QuestPoint[],
  from: QuestPoint | undefined,
  to: QuestPoint | undefined,
): QuestPoint[] {
  if (!from || !to || from.x !== to.x || from.y !== to.y) return points;
  return points.map(({ x, y }) => ({ x: x + from.x, y: y + from.y }));
}

/**
 * Saves where cards now are, with the points of the lines between them, or
 * null when no card moved.
 */
export function moveCards(
  quest: Quest,
  positions: { id: string; x: number; y: number }[],
): QuestFlowChange | null {
  const nodes = movedCards(quest, positions);
  if (nodes.length === 0) return null;
  const steps = new Map(
    nodes.map(({ id, x, y }) => {
      const before = quest.nodes.find((node) => node.id === id)!;
      return [id, { x: x - before.x, y: y - before.y }];
    }),
  );
  const paths = quest.paths.flatMap(({ id, fromNodeId, toNodeId, points }) => {
    const moved = movedPoints(
      points,
      steps.get(fromNodeId),
      steps.get(toNodeId ?? ""),
    );
    return id === null || moved === points || points.length === 0
      ? []
      : [{ id, points: moved }];
  });
  return { nodes, ...(paths.length > 0 && { paths }) };
}

/**
 * Puts cards in the places Tidy up found. Its lines need no points, and old
 * ones would lead them past where the cards were.
 */
export function tidyCards(
  quest: Quest,
  places: ReadonlyMap<string, { x: number; y: number }>,
): QuestFlowChange | null {
  const nodes = movedCards(
    quest,
    Array.from(places, ([id, place]) => ({ id, ...place })),
  );
  const paths = quest.paths.flatMap(({ id, points }) =>
    id !== null && points.length > 0 ? [{ id, points: [] }] : [],
  );
  if (nodes.length === 0 && paths.length === 0) return null;
  return {
    ...(nodes.length > 0 && { nodes }),
    ...(paths.length > 0 && { paths }),
  };
}

/**
 * About how tall a card is, for placing cards the browser hasn't drawn. The
 * flowchart passes measured heights to tidyLayout where it has them.
 */
export function cardHeight(quest: Quest, node: QuestNode): number {
  const text = node.description
    ? 4 + 17 * Math.min(2, Math.ceil(node.description.length / 30))
    : 0;
  const links =
    node.kind === "STEP" && (node.location || node.characters.length > 0)
      ? 36
      : 0;
  const speakers = node.conversation?.speakers.length ? 30 : 0;
  const rows =
    node.kind === "CHOICE" || node.kind === "CONVERSATION"
      ? pathRows(quest, node.id).reduce(
          (height, row, _index, all) =>
            onlyPath(all) ? 0 : height + (row.conditions.length > 0 ? 54 : 37),
          0,
        )
      : 0;
  const addOutcomeRow = node.kind === "CONVERSATION" ? 37 : 0;
  return 68 + text + links + speakers + rows + addOutcomeRow;
}

/** The first place at or below a point where a new card covers no other. */
export function freePosition(
  quest: Quest,
  at: { x: number; y: number },
): { x: number; y: number } {
  const newCardHeight = 140;
  const inColumn = quest.nodes
    .filter((node) => Math.abs(node.x - at.x) < CARD_WIDTH)
    .sort((a, b) => a.y - b.y);
  let y = at.y;
  for (const node of inColumn) {
    const bottom = node.y + cardHeight(quest, node);
    if (y < bottom && node.y < y + newCardHeight) y = bottom + CARD_GAP;
  }
  return { x: at.x, y };
}

/** Every path on the flowchart, from left to right and top to bottom. */
function allRows(quest: Quest): PathRow[] {
  return [...quest.nodes]
    .sort((a, b) => a.x - b.x || a.y - b.y)
    .flatMap((node) => pathRows(quest, node.id));
}

/** Paths that lead nowhere yet, from left to right and top to bottom. */
export function deadEnds(quest: Quest): PathRow[] {
  return allRows(quest).filter((row) => row.toNodeId === null);
}

/**
 * The path that leads nowhere to show after `current`: the next one from
 * left to right, or the first after the last.
 */
export function nextDeadEnd(
  quest: Quest,
  current: PathKey | null,
): PathRow | null {
  const rows = allRows(quest);
  const at = rows.findIndex((row) => samePath(row, current));
  return (
    [...rows.slice(at + 1), ...rows].find((row) => row.toNodeId === null) ??
    null
  );
}

function linked<T>(
  id: string | null | undefined,
  current: T | null,
  find: (id: string) => T | undefined,
): T | null {
  if (id === undefined) return current;
  return id === null ? null : (find(id) ?? null);
}

function applyNode(
  current: QuestNode | undefined,
  input: QuestNodeInput,
  lookups: FlowLookups,
): QuestNode | null {
  const kind = current?.kind ?? input.kind;
  if (!kind) return null;
  const base: QuestNode = current ?? {
    id: input.id,
    kind,
    title: "",
    description: null,
    x: 0,
    y: 0,
    location: null,
    characters: [],
    timelineEvent: null,
    conversation: null,
    outcomes: [],
  };
  const conversation = linked(input.conversationId, base.conversation, (id) =>
    lookups.conversations.get(id),
  );
  return {
    ...base,
    title: conversation?.name ?? input.title ?? base.title,
    description:
      input.description === undefined ? base.description : input.description,
    x: input.x ?? base.x,
    y: input.y ?? base.y,
    location: linked(input.locationId, base.location, (id) =>
      lookups.entities.get(id),
    ),
    characters:
      input.characterIds?.flatMap((id) => {
        const character =
          base.characters.find((c) => c.id === id) ?? lookups.entities.get(id);
        return character ? [character] : [];
      }) ?? base.characters,
    timelineEvent: linked(input.timelineEventId, base.timelineEvent, (id) =>
      lookups.events.get(id),
    ),
    conversation,
    outcomes: input.outcomes
      ? factUses(input.outcomes, lookups.factOf)
      : base.outcomes,
  };
}

function applyPath(
  current: QuestPath | undefined,
  input: QuestPathInput,
  { factOf }: FlowLookups,
): QuestPath | null {
  const fromNodeId = current?.fromNodeId ?? input.fromNodeId;
  if (!fromNodeId) return null;
  const toNodeId =
    input.toNodeId === undefined ? (current?.toNodeId ?? null) : input.toNodeId;
  return {
    id: input.id,
    fromNodeId,
    toNodeId,
    label: input.label ?? current?.label ?? "",
    conditions: input.conditions
      ? factUses(input.conditions, factOf)
      : (current?.conditions ?? []),
    outcomes: input.outcomes
      ? factUses(input.outcomes, factOf)
      : (current?.outcomes ?? []),
    sortOrder: input.sortOrder ?? current?.sortOrder ?? 0,
    endingLineId: current?.endingLineId ?? input.endingLineId ?? null,
    points: toNodeId === null ? [] : (input.points ?? current?.points ?? []),
  };
}

/** Lists a new outcome on every card of its conversation, not connected yet. */
function applyOutcome(
  nodes: readonly QuestNode[],
  paths: QuestPath[],
  { id, nodeId, name }: QuestOutcomeInput,
): QuestPath[] {
  const card = nodes.find((node) => node.id === nodeId);
  const cardIds = new Set(
    nodes.filter((node) => sameConversation(node, card)).map((node) => node.id),
  );
  return [
    // The path of a card without outcomes, listed before it is first saved.
    ...paths.filter(
      (path) =>
        !cardIds.has(path.fromNodeId) ||
        path.id !== null ||
        path.endingLineId !== null,
    ),
    ...[...cardIds].map((fromNodeId): QuestPath => ({
      id: null,
      fromNodeId,
      toNodeId: null,
      label: name,
      conditions: [],
      outcomes: [],
      sortOrder: paths.filter(
        (path) => path.fromNodeId === fromNodeId && path.endingLineId !== null,
      ).length,
      endingLineId: id,
      points: [],
    })),
  ];
}

/** Replaces the item at an index, or adds the item when there is none. */
function put<T>(items: T[], index: number, item: T | null): T[] {
  if (item === null) return items;
  if (index < 0) return [...items, item];
  return items.map((other, i) => (i === index ? item : other));
}

/** The quest as it is once a change saves, following the API's rules. */
export function applyFlowChange(
  quest: Quest,
  change: QuestFlowChange,
  lookups: FlowLookups,
): Quest {
  let { nodes, paths } = quest;
  for (const input of change.nodes ?? []) {
    const at = nodes.findIndex((node) => node.id === input.id);
    nodes = put(nodes, at, applyNode(nodes[at], input, lookups));
  }
  for (const input of change.newOutcomes ?? []) {
    paths = applyOutcome(nodes, paths, input);
  }
  for (const input of change.paths ?? []) {
    // A conversation's ending is listed before its path is first saved.
    const at = paths.findIndex(
      (path) =>
        path.id === input.id ||
        (path.id === null &&
          path.fromNodeId === input.fromNodeId &&
          path.endingLineId === (input.endingLineId ?? null)),
    );
    paths = put(paths, at, applyPath(paths[at], input, lookups));
  }
  const goneNodes = new Set(change.deleteNodeIds);
  const gonePaths = new Set(change.deletePathIds);
  if (goneNodes.size > 0 || gonePaths.size > 0) {
    nodes = nodes.filter((node) => !goneNodes.has(node.id));
    paths = paths
      .filter(
        (path) =>
          !goneNodes.has(path.fromNodeId) &&
          !(path.id !== null && gonePaths.has(path.id)),
      )
      .map((path) =>
        path.toNodeId !== null && goneNodes.has(path.toNodeId)
          ? { ...path, toNodeId: null, points: [] }
          : path,
      );
  }
  const endingCount = nodes.filter((node) => node.kind === "ENDING").length;
  return {
    ...quest,
    nodes,
    paths,
    endingCount,
    stepCount: nodes.length - endingCount,
  };
}
