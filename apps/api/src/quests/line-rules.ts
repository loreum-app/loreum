import { BadRequestException, ConflictException } from "@nestjs/common";
import {
  QUEST_LIMITS,
  type CheckOutcome,
  type ConversationLineChange,
  type ConversationLineInput,
  type ConversationLineKind,
  type QuestOutcomeInput,
} from "@loreum/types";
import type { StoredUse, WithStoredUses } from "../story-facts/fact-uses";
import { assertClientId, assertDistinctIds } from "./row-changes";

type LineInput = WithStoredUses<ConversationLineInput>;

/** A request's change, with its conditions and outcomes as they are stored. */
export type LineChange = Omit<ConversationLineChange, "lines"> & {
  lines?: LineInput[];
};

/** A line as stored. */
export interface TreeLine {
  id: string;
  parentId: string | null;
  sortOrder: number;
  kind: ConversationLineKind;
  text: string;
  speakerId: string | null;
  direction: string | null;
  conditions: StoredUse[];
  outcomes: StoredUse[];
  goesToId: string | null;
  difficulty: string | null;
  outcome: CheckOutcome | null;
}

type TreePosition = Pick<TreeLine, "id" | "parentId" | "sortOrder">;

function childrenByParent<T extends TreePosition>(
  lines: readonly T[],
): Map<string | null, T[]> {
  const children = new Map<string | null, T[]>();
  for (const line of lines) {
    const siblings = children.get(line.parentId);
    if (siblings) siblings.push(line);
    else children.set(line.parentId, [line]);
  }
  for (const siblings of children.values()) {
    siblings.sort(
      (a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1),
    );
  }
  return children;
}

/**
 * Lines as they read: parents before children, siblings in order, and each
 * line followed by everything under it.
 */
export function inReadingOrder<T extends TreePosition>(
  lines: readonly T[],
): T[] {
  const children = childrenByParent(lines);
  const ordered: T[] = [];
  // A stack, since a conversation can be as deep as it has lines.
  const next = [...(children.get(null) ?? [])].reverse();
  while (next.length) {
    const line = next.pop()!;
    ordered.push(line);
    next.push(...[...(children.get(line.id) ?? [])].reverse());
  }
  return ordered;
}

type OutlineLine = TreePosition & Pick<TreeLine, "kind">;

/**
 * Whether an outcome can be added without asking where: the conversation is
 * empty, or is one line whose replies each lead straight to an ending.
 */
export function takesOutcomes(lines: readonly OutlineLine[]): boolean {
  if (lines.length === 0) return true;
  const children = childrenByParent(lines);
  const [first, ...others] = children.get(null) ?? [];
  if (first?.kind !== "LINE" || others.length > 0) return false;
  const replies = children.get(first.id) ?? [];
  return (
    replies.length > 0 &&
    replies.every((reply) => {
      const [next] = children.get(reply.id) ?? [];
      return reply.kind === "REPLY" && next?.kind === "ENDING";
    })
  );
}

/**
 * The first line that nothing follows yet, where an ending can go. A reply
 * comes before a line, after which play can go back to the replies.
 */
export function openLineIn(lines: readonly OutlineLine[]): string | null {
  const followed = new Set(lines.map((line) => line.parentId));
  const open = inReadingOrder(lines).filter((line) => !followed.has(line.id));
  const line =
    open.find(({ kind }) => kind === "REPLY") ??
    open.find(({ kind }) => kind === "LINE");
  return line?.id ?? null;
}

/** The change that adds outcomes to a conversation that takes them. */
export function outcomeLines(
  lines: readonly OutlineLine[],
  outcomes: readonly QuestOutcomeInput[],
): LineChange {
  if (!takesOutcomes(lines)) {
    throw new ConflictException(
      "This conversation has other lines now. Open it to choose where the outcome goes.",
    );
  }
  const taken = lines.find((line) =>
    outcomes.some(({ id, replyId }) => line.id === id || line.id === replyId),
  );
  if (taken) {
    throw new BadRequestException(
      `The id "${taken.id}" is already used by a line in this conversation. A new outcome needs new ids.`,
    );
  }
  const first = lines.find((line) => line.parentId === null);
  const parentId = first?.id ?? outcomes[0]!.firstLineId;
  return {
    lines: [
      ...(first ? [] : [{ id: parentId, kind: "LINE" as const }]),
      ...outcomes.flatMap(({ id, replyId, name }) => [
        { id: replyId, kind: "REPLY" as const, parentId, text: name },
        { id, kind: "ENDING" as const, parentId: replyId, text: name },
      ]),
    ],
  };
}

/**
 * The lines after a change, checked against the tree rules in
 * docs/superpowers/specs/2026-12-23-quests-and-dialogue.md. Whether the
 * speakers exist in the world is for the caller to check.
 */
export function applyLineChange(
  lines: readonly TreeLine[],
  change: LineChange,
): TreeLine[] {
  const inputs = change.lines ?? [];
  assertDistinctIds("line", inputs, change.deleteLineIds ?? []);

  const byId = new Map(lines.map((line) => [line.id, line]));
  for (const input of inputs) {
    const current = byId.get(input.id);
    byId.set(input.id, current ? changedLine(current, input) : newLine(input));
  }
  placeLast(byId, lines, inputs);
  for (const line of byId.values()) {
    if (line.parentId !== null && !byId.has(line.parentId)) {
      throw new BadRequestException(
        `The line "${line.id}" follows "${line.parentId}", which is not in this conversation.`,
      );
    }
  }
  // Lines on a loop of parents are reached from no first line.
  const all = [...byId.values()];
  const reached = inReadingOrder(all);
  if (reached.length < all.length) {
    const found = new Set(reached.map((line) => line.id));
    const lost = all.find((line) => !found.has(line.id))!;
    throw new BadRequestException(
      `The line "${lost.id}" can't come under a line that follows it.`,
    );
  }

  const deleted = withFollowing(reached, new Set(change.deleteLineIds));
  const result = reached.filter((line) => !deleted.has(line.id));
  assertTree(result);
  if (result.length > QUEST_LIMITS.lines && result.length > lines.length) {
    throw new BadRequestException(
      `A conversation holds at most ${QUEST_LIMITS.lines.toLocaleString("en-US")} lines.`,
    );
  }
  return result;
}

/** The deleted lines, everything under them, and every jump to one of those. */
function withFollowing(
  inOrder: readonly TreeLine[],
  deletedIds: ReadonlySet<string>,
): Set<string> {
  const deleted = new Set<string>();
  for (const line of inOrder) {
    const under = line.parentId !== null && deleted.has(line.parentId);
    if (under || deletedIds.has(line.id)) deleted.add(line.id);
  }
  // Nothing comes under a jump, so deleting jumps deletes nothing more.
  const jumps = inOrder.filter(
    (line) => line.goesToId !== null && deleted.has(line.goesToId),
  );
  for (const jump of jumps) deleted.add(jump.id);
  return deleted;
}

function lineFields(input: LineInput): Partial<TreeLine> {
  return {
    ...(input.parentId !== undefined && { parentId: input.parentId }),
    ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
    ...(input.text !== undefined && { text: input.text }),
    ...(input.speakerId !== undefined && { speakerId: input.speakerId }),
    ...(input.direction !== undefined && {
      direction: input.direction?.trim() || null,
    }),
    ...(input.conditions !== undefined && { conditions: input.conditions }),
    ...(input.outcomes !== undefined && { outcomes: input.outcomes }),
    ...(input.goesToId !== undefined && { goesToId: input.goesToId }),
    ...(input.difficulty !== undefined && {
      difficulty: input.difficulty?.trim() || null,
    }),
    ...(input.outcome !== undefined && { outcome: input.outcome }),
  };
}

function newLine(input: LineInput): TreeLine {
  assertClientId("line", input.id);
  if (input.kind === undefined) {
    throw new BadRequestException(`The new line "${input.id}" needs a kind.`);
  }
  return {
    id: input.id,
    kind: input.kind,
    parentId: null,
    sortOrder: 0,
    text: "",
    speakerId: null,
    direction: null,
    conditions: [],
    outcomes: [],
    goesToId: null,
    difficulty: null,
    outcome: null,
    ...lineFields(input),
  };
}

function changedLine(current: TreeLine, input: LineInput): TreeLine {
  if (input.kind !== undefined && input.kind !== current.kind) {
    throw new BadRequestException(
      `The line "${current.id}" is a ${current.kind} and keeps its kind.`,
    );
  }
  // A line moved away from a check no longer follows its pass or fail.
  const moved =
    input.parentId !== undefined && input.parentId !== current.parentId;
  return {
    ...current,
    ...(moved && { outcome: null }),
    ...lineFields(input),
  };
}

/**
 * Gives a new line, or one moved under another line, the place after its
 * siblings when the client sends no sortOrder.
 */
function placeLast(
  byId: Map<string, TreeLine>,
  before: readonly TreeLine[],
  inputs: readonly LineInput[],
): void {
  const parentBefore = new Map(before.map((line) => [line.id, line.parentId]));
  const unplaced = new Set(
    inputs
      .filter(
        ({ id, sortOrder }) =>
          sortOrder === undefined &&
          parentBefore.get(id) !== byId.get(id)!.parentId,
      )
      .map(({ id }) => id),
  );
  const last = new Map<string | null, number>();
  for (const line of byId.values()) {
    if (unplaced.has(line.id)) continue;
    last.set(
      line.parentId,
      Math.max(last.get(line.parentId) ?? -1, line.sortOrder),
    );
  }
  for (const id of unplaced) {
    const line = byId.get(id)!;
    const sortOrder = (last.get(line.parentId) ?? -1) + 1;
    last.set(line.parentId, sortOrder);
    byId.set(id, { ...line, sortOrder });
  }
}

function assertTree(lines: readonly TreeLine[]): void {
  const byId = new Map(lines.map((line) => [line.id, line]));
  for (const line of lines) assertLine(line, byId);
  for (const [parentId, children] of childrenByParent(lines)) {
    if (parentId === null) {
      const other = children.find(
        (line) => line.kind !== "LINE" && line.kind !== "SECTION",
      );
      if (other) {
        throw new BadRequestException(
          `A conversation starts with a LINE or a SECTION, so the ${other.kind} "${other.id}" needs a parentId.`,
        );
      }
      continue;
    }
    assertFollows(byId.get(parentId)!, children);
  }
}

/** What each kind of line may hold. */
function assertLine(line: TreeLine, byId: ReadonlyMap<string, TreeLine>): void {
  if (line.speakerId !== null && line.kind !== "LINE") {
    throw new BadRequestException(
      `The ${line.kind} "${line.id}" can't have a speaker; only a LINE is spoken by a character.`,
    );
  }
  if (
    line.direction !== null &&
    line.kind !== "LINE" &&
    line.kind !== "REPLY"
  ) {
    throw new BadRequestException(
      `The ${line.kind} "${line.id}" can't have a direction; nobody says it.`,
    );
  }
  if (line.kind === "JUMP") {
    if (line.text) {
      throw new BadRequestException(`The JUMP "${line.id}" can't have text.`);
    }
    const target = byId.get(line.goesToId ?? "")?.kind;
    if (target !== "LINE" && target !== "SECTION") {
      throw new BadRequestException(
        `The JUMP "${line.id}" needs a goesToId that is a LINE or SECTION of this conversation.`,
      );
    }
  } else if (line.goesToId !== null) {
    throw new BadRequestException(
      `The ${line.kind} "${line.id}" can't have a goesToId; only a JUMP continues at another line.`,
    );
  }
  if (line.difficulty !== null && line.kind !== "CHECK") {
    throw new BadRequestException(
      `The ${line.kind} "${line.id}" can't have a difficulty; only a CHECK does.`,
    );
  }
  if (
    line.kind === "SECTION" &&
    (line.parentId !== null || line.conditions.length || line.outcomes.length)
  ) {
    throw new BadRequestException(
      `The SECTION "${line.id}" only has a name, so it can't have a parentId or conditions.`,
    );
  }
  const followsCheck = byId.get(line.parentId ?? "")?.kind === "CHECK";
  if (followsCheck !== (line.outcome !== null)) {
    throw new BadRequestException(
      followsCheck
        ? `The ${line.kind} "${line.id}" follows a CHECK, so it needs an outcome.`
        : `The ${line.kind} "${line.id}" can't have an outcome; only a line that follows a CHECK does.`,
    );
  }
}

/** Which lines may follow a line. */
function assertFollows(parent: TreeLine, children: readonly TreeLine[]): void {
  if (parent.kind === "ENDING" || parent.kind === "JUMP") {
    throw new BadRequestException(
      `Nothing can follow the ${parent.kind} "${parent.id}".`,
    );
  }
  const replies = children.filter((line) => line.kind === "REPLY").length;
  if (parent.kind === "SECTION") {
    if (children.some((line) => line.kind !== "LINE")) {
      throw new BadRequestException(
        `The SECTION "${parent.id}" can only be followed by a LINE, or by several that are alternatives.`,
      );
    }
    return;
  }
  if (parent.kind === "CHECK") {
    const outcomes = new Set(children.map((line) => line.outcome));
    if (replies || outcomes.size < children.length) {
      throw new BadRequestException(
        `The CHECK "${parent.id}" can be followed by one LINE, ENDING, JUMP, or CHECK for a pass, and one for a fail.`,
      );
    }
    return;
  }
  if (parent.kind === "REPLY") {
    if (children.length > 1 || replies) {
      throw new BadRequestException(
        `The REPLY "${parent.id}" can be followed by one LINE, ENDING, JUMP, or CHECK.`,
      );
    }
    return;
  }
  if (replies !== children.length && children.length > 1) {
    throw new BadRequestException(
      `The LINE "${parent.id}" can be followed by replies, or by one LINE, ENDING, JUMP, or CHECK.`,
    );
  }
}
