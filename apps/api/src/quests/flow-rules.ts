import { BadRequestException, ConflictException } from "@nestjs/common";
import {
  QUEST_LIMITS,
  type QuestFlowChange,
  type QuestNodeInput,
  type QuestNodeKind,
  type QuestPathInput,
  type QuestPoint,
} from "@loreum/types";
import type { StoredUse, WithStoredUses } from "../story-facts/fact-uses";
import { assertClientId, assertDistinctIds } from "./row-changes";

type NodeInput = WithStoredUses<QuestNodeInput>;
type PathInput = WithStoredUses<QuestPathInput>;

/** A request's change, with its conditions and outcomes as they are stored. */
export type FlowChange = Omit<QuestFlowChange, "nodes" | "paths"> & {
  nodes?: NodeInput[];
  paths?: PathInput[];
};

/** A card as stored, with the characters linked to it, sorted by id. */
export interface FlowNode {
  id: string;
  kind: QuestNodeKind;
  title: string;
  description: string | null;
  x: number;
  y: number;
  locationId: string | null;
  timelineEventId: string | null;
  conversationId: string | null;
  outcomes: StoredUse[];
  characterIds: string[];
}

/** A path as stored. */
export interface FlowPath {
  id: string;
  fromNodeId: string;
  toNodeId: string | null;
  label: string;
  conditions: StoredUse[];
  outcomes: StoredUse[];
  sortOrder: number;
  endingLineId: string | null;
  /** Null when there are none, never an empty list. */
  points: QuestPoint[] | null;
}

export interface Flow {
  nodes: FlowNode[];
  paths: FlowPath[];
}

const KIND_LABEL: Record<QuestNodeKind, string> = {
  STEP: "step",
  CHOICE: "choice",
  CONVERSATION: "conversation",
  ENDING: "ending",
};

/** A card in an error message: its title when it has one. */
function cardName(node: FlowNode): string {
  return node.title
    ? `The ${KIND_LABEL[node.kind]} "${node.title}"`
    : `The ${KIND_LABEL[node.kind]} card "${node.id}"`;
}

/**
 * The flowchart after a change, checked against the rules in
 * docs/superpowers/specs/2026-12-23-quests-and-dialogue.md. Whether linked
 * records exist in the world is for the caller to check.
 *
 * `endingsOf` holds the ENDING line ids of each conversation a card uses or
 * would use.
 */
export function applyFlowChange(
  flow: Flow,
  change: FlowChange,
  endingsOf: ReadonlyMap<string, ReadonlySet<string>>,
): Flow {
  const nodeInputs = change.nodes ?? [];
  const pathInputs = change.paths ?? [];
  assertDistinctIds("card", nodeInputs, change.deleteNodeIds ?? []);
  assertDistinctIds("path", pathInputs, change.deletePathIds ?? []);

  const deletedNodes = new Set(change.deleteNodeIds);
  const deletedPaths = new Set(change.deletePathIds);

  const nodes = new Map(
    flow.nodes
      .filter((node) => !deletedNodes.has(node.id))
      .map((node) => [node.id, node]),
  );
  const newConversation = new Set<string>();
  for (const input of nodeInputs) {
    const current = nodes.get(input.id);
    const next = current ? changedNode(current, input) : newNode(input);
    if (current && current.conversationId !== next.conversationId) {
      newConversation.add(next.id);
    }
    nodes.set(next.id, next);
  }

  const paths = new Map<string, FlowPath>();
  for (const path of flow.paths) {
    if (deletedPaths.has(path.id) || !nodes.has(path.fromNodeId)) continue;
    // The endings of a card's earlier conversation are not its endings now.
    if (newConversation.has(path.fromNodeId)) {
      const { conversationId } = nodes.get(path.fromNodeId)!;
      const endings = endingsOf.get(conversationId!);
      if (path.endingLineId !== null && !endings?.has(path.endingLineId)) {
        continue;
      }
    }
    const leadsNowhere =
      path.toNodeId !== null && deletedNodes.has(path.toNodeId);
    paths.set(
      path.id,
      leadsNowhere ? { ...path, toNodeId: null, points: null } : path,
    );
  }
  for (const input of pathInputs) {
    const current = paths.get(input.id);
    const wanted = current
      ? changedPath(current, input)
      : newPath(input, [...paths.values()]);
    // Without a card to lead to, there is no line to bend.
    const next =
      wanted.toNodeId === null ? { ...wanted, points: null } : wanted;
    const from = nodes.get(next.fromNodeId);
    if (!from) {
      throw new BadRequestException(
        `The path "${next.id}" starts at "${next.fromNodeId}", which is not a card of this quest.`,
      );
    }
    if (next.toNodeId !== null && !nodes.has(next.toNodeId)) {
      throw new BadRequestException(
        `The path "${next.id}" leads to "${next.toNodeId}", which is not a card of this quest.`,
      );
    }
    assertPathFits(next, from, current === undefined, endingsOf);
    paths.set(next.id, next);
  }

  const result = { nodes: [...nodes.values()], paths: [...paths.values()] };
  assertPathCounts(result);
  assertWithinLimit("cards", QUEST_LIMITS.nodes, flow.nodes, result.nodes);
  assertWithinLimit("paths", QUEST_LIMITS.paths, flow.paths, result.paths);
  return result;
}

/** The fields a client sends that hold the same values on every card. */
function nodeFields(input: NodeInput): Partial<FlowNode> {
  return {
    ...(input.title !== undefined && { title: input.title.trim() }),
    ...(input.description !== undefined && {
      description: input.description || null,
    }),
    ...(input.x !== undefined && { x: input.x }),
    ...(input.y !== undefined && { y: input.y }),
    ...(input.locationId !== undefined && { locationId: input.locationId }),
    ...(input.timelineEventId !== undefined && {
      timelineEventId: input.timelineEventId,
    }),
    ...(input.conversationId !== undefined && {
      conversationId: input.conversationId,
    }),
    ...(input.outcomes !== undefined && { outcomes: input.outcomes }),
    ...(input.characterIds !== undefined && {
      characterIds: [...new Set(input.characterIds)].sort(),
    }),
  };
}

/** A CONVERSATION card has a conversation, whose name is its title; no other card has one. */
function checkedNode(node: FlowNode): FlowNode {
  if (node.kind !== "CONVERSATION") {
    if (node.conversationId === null) return node;
    throw new BadRequestException(
      `${cardName(node)} can't have a conversation; only conversation cards do.`,
    );
  }
  if (node.conversationId === null) {
    throw new BadRequestException(
      `The conversation card "${node.id}" needs a conversationId.`,
    );
  }
  return { ...node, title: "" };
}

function newNode(input: NodeInput): FlowNode {
  assertClientId("card", input.id);
  if (input.kind === undefined) {
    throw new BadRequestException(`The new card "${input.id}" needs a kind.`);
  }
  return checkedNode({
    id: input.id,
    kind: input.kind,
    title: "",
    description: null,
    x: 0,
    y: 0,
    locationId: null,
    timelineEventId: null,
    conversationId: null,
    outcomes: [],
    characterIds: [],
    ...nodeFields(input),
  });
}

function changedNode(current: FlowNode, input: NodeInput): FlowNode {
  if (input.kind !== undefined && input.kind !== current.kind) {
    throw new BadRequestException(
      `${cardName(current)} can't become a ${KIND_LABEL[input.kind]}; a card keeps its kind.`,
    );
  }
  return checkedNode({ ...current, ...nodeFields(input) });
}

function pathFields(input: PathInput): Partial<FlowPath> {
  return {
    ...(input.toNodeId !== undefined && { toNodeId: input.toNodeId }),
    ...(input.label !== undefined && { label: input.label.trim() }),
    ...(input.conditions !== undefined && { conditions: input.conditions }),
    ...(input.outcomes !== undefined && { outcomes: input.outcomes }),
    ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
    ...(input.points !== undefined && {
      points: input.points.length
        ? input.points.map(({ x, y }) => ({ x, y }))
        : null,
    }),
  };
}

function newPath(input: PathInput, paths: readonly FlowPath[]): FlowPath {
  assertClientId("path", input.id);
  const { fromNodeId } = input;
  if (fromNodeId === undefined) {
    throw new BadRequestException(
      `The new path "${input.id}" needs a fromNodeId.`,
    );
  }
  const siblings = paths.filter((path) => path.fromNodeId === fromNodeId);
  return {
    id: input.id,
    fromNodeId,
    toNodeId: null,
    label: "",
    conditions: [],
    outcomes: [],
    sortOrder: Math.max(-1, ...siblings.map((path) => path.sortOrder)) + 1,
    endingLineId: input.endingLineId ?? null,
    points: null,
    ...pathFields(input),
  };
}

function changedPath(current: FlowPath, input: PathInput): FlowPath {
  if (
    input.fromNodeId !== undefined &&
    input.fromNodeId !== current.fromNodeId
  ) {
    throw new BadRequestException(
      `The path "${current.id}" can't start at another card. Delete it and add a new one.`,
    );
  }
  if (
    input.endingLineId !== undefined &&
    input.endingLineId !== current.endingLineId
  ) {
    throw new BadRequestException(
      `The path "${current.id}" can't continue another ending. Delete it and add a new one.`,
    );
  }
  return { ...current, ...pathFields(input) };
}

/** What a path may hold depends on the card it leaves. */
function assertPathFits(
  path: FlowPath,
  from: FlowNode,
  isNew: boolean,
  endingsOf: ReadonlyMap<string, ReadonlySet<string>>,
): void {
  if (from.kind === "ENDING") {
    throw new BadRequestException(`${cardName(from)} can't have paths.`);
  }
  if (from.kind === "CONVERSATION") {
    const endings = endingsOf.get(from.conversationId!);
    if (
      isNew &&
      path.endingLineId !== null &&
      !endings?.has(path.endingLineId)
    ) {
      throw new BadRequestException(
        `The path "${path.id}" leaves a conversation card, so an endingLineId must be an ending of that conversation.`,
      );
    }
  } else if (path.endingLineId !== null) {
    throw new BadRequestException(
      `The path "${path.id}" has an endingLineId, which only paths from a conversation card have.`,
    );
  }
  if (from.kind === "CHOICE") {
    if (!path.label) {
      throw new BadRequestException(
        `${cardName(from)} has an option without a label.`,
      );
    }
    return;
  }
  if (path.label || path.conditions.length || path.outcomes.length) {
    throw new BadRequestException(
      from.kind === "STEP"
        ? `The path "${path.id}" leaves a step, so it has no label or conditions.`
        : `The path "${path.id}" leaves a conversation card, so its label and conditions are set on the ending's line.`,
    );
  }
}

function assertPathCounts({ nodes, paths }: Flow): void {
  const kindOf = new Map(nodes.map((node) => [node.id, node]));
  const taken = new Set<string>();
  for (const path of paths) {
    const from = kindOf.get(path.fromNodeId)!;
    if (from.kind === "CHOICE") continue;
    const slot = `${from.id}:${path.endingLineId ?? ""}`;
    if (taken.has(slot)) {
      throw from.kind === "STEP"
        ? new BadRequestException(
            `${cardName(from)} can have only one path. Use a choice for several.`,
          )
        : new ConflictException(
            path.endingLineId === null
              ? `${cardName(from)} already has a path for when it ends any other way. Change that path.`
              : `The ending "${path.endingLineId}" already has a path from this card. Change that path.`,
          );
    }
    taken.add(slot);
  }
}

function assertWithinLimit(
  what: string,
  limit: number,
  before: readonly unknown[],
  after: readonly unknown[],
): void {
  if (after.length > limit && after.length > before.length) {
    throw new BadRequestException(
      `A quest holds at most ${limit.toLocaleString("en-US")} ${what}.`,
    );
  }
}
