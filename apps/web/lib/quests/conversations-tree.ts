import type {
  ConversationLine,
  ConversationLineChange,
  ConversationLineInput,
  ConversationLineKind,
  QuestEntityRef,
} from "@loreum/types";

/*
 * The tree of a conversation's lines, and the changes an editor makes to it.
 * Every function is pure: one that changes the tree returns the
 * ConversationLineChange that does it, and applyLineChange shows the result
 * before the API answers. The rules are in
 * docs/superpowers/specs/2026-12-23-quests-and-dialogue.md: replies follow a
 * LINE, and otherwise one LINE, ENDING, or JUMP follows a LINE or REPLY.
 */

export interface LineTree {
  byId: ReadonlyMap<string, ConversationLine>;
  /** Children in order, by parent; opening lines are under null. */
  children: ReadonlyMap<string | null, readonly ConversationLine[]>;
}

export function lineTree(lines: readonly ConversationLine[]): LineTree {
  const children = new Map<string | null, ConversationLine[]>();
  for (const line of lines) {
    const siblings = children.get(line.parentId);
    if (siblings) siblings.push(line);
    else children.set(line.parentId, [line]);
  }
  for (const siblings of children.values()) {
    siblings.sort((a, b) => a.sortOrder - b.sortOrder);
  }
  return { byId: new Map(lines.map((line) => [line.id, line])), children };
}

export function childrenOf(
  tree: LineTree,
  id: string | null,
): readonly ConversationLine[] {
  return tree.children.get(id) ?? [];
}

/** The line and everything under it, as they read. */
export function branchOf(tree: LineTree, id: string): ConversationLine[] {
  const branch: ConversationLine[] = [];
  // A stack, since a conversation can be as deep as it has lines.
  const next = [tree.byId.get(id)];
  while (next.length > 0) {
    const line = next.pop();
    if (!line) continue;
    branch.push(line);
    next.push(...[...childrenOf(tree, line.id)].reverse());
  }
  return branch;
}

/** The lines above a line, the nearest first. */
export function ancestorsOf(tree: LineTree, id: string): ConversationLine[] {
  const above: ConversationLine[] = [];
  let line = tree.byId.get(id);
  while (line?.parentId != null && above.length < tree.byId.size) {
    line = tree.byId.get(line.parentId);
    if (line) above.push(line);
  }
  return above;
}

/** Who speaks in the conversation, in order of first line. */
export function speakersIn(tree: LineTree): QuestEntityRef[] {
  const speakers = new Map<string, QuestEntityRef>();
  for (const opening of childrenOf(tree, null)) {
    for (const { speaker } of branchOf(tree, opening.id)) {
      if (speaker && !speakers.has(speaker.id)) {
        speakers.set(speaker.id, speaker);
      }
    }
  }
  return [...speakers.values()];
}

const ID_CHARACTERS = "0123456789abcdefghijklmnopqrstuvwxyz";

/** A new line's id, in the form CLIENT_ID_PATTERN asks for. */
export function newLineId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => ID_CHARACTERS[byte % 36]).join("");
}

/** Finds a character a change names as speaker. */
export type SpeakerLookup = (id: string) => QuestEntityRef | null;

function changedLine(
  line: ConversationLine,
  input: ConversationLineInput,
  speakerOf: SpeakerLookup,
): ConversationLine {
  const { speakerId, ...fields } = input;
  return {
    ...line,
    ...fields,
    ...(speakerId !== undefined && {
      speaker: speakerId === null ? null : speakerOf(speakerId),
    }),
  };
}

/**
 * The lines after a change, as the API will save it: deleting a line deletes
 * everything under it and every jump to any of those. Lines the change
 * doesn't touch are the same objects. An input for a line that doesn't exist
 * is ignored unless it has the kind a new line needs.
 */
export function applyLineChange(
  lines: readonly ConversationLine[],
  change: ConversationLineChange,
  speakerOf: SpeakerLookup,
): ConversationLine[] {
  const byId = new Map(lines.map((line) => [line.id, line]));
  for (const input of change.lines ?? []) {
    const current = byId.get(input.id);
    if (current) {
      byId.set(input.id, changedLine(current, input, speakerOf));
    } else if (input.kind) {
      const empty: ConversationLine = {
        id: input.id,
        kind: input.kind,
        parentId: null,
        sortOrder: 0,
        text: "",
        speaker: null,
        direction: null,
        onlyIf: [],
        makesTrue: [],
        goesToId: null,
      };
      byId.set(input.id, changedLine(empty, input, speakerOf));
    }
  }
  const changed = [...byId.values()];
  if (!change.deleteLineIds?.length) return changed;
  const tree = lineTree(changed);
  const deleted = new Set(
    change.deleteLineIds.flatMap((id) => branchOf(tree, id)).map((l) => l.id),
  );
  return changed.filter(
    (line) =>
      !deleted.has(line.id) &&
      !(line.goesToId !== null && deleted.has(line.goesToId)),
  );
}

/** Where a new line goes. */
export interface LinePlace {
  /** The line it follows; null for an opening line. */
  parentId: string | null;
  /** The sibling it comes after; without one it comes last. */
  afterId?: string;
}

/**
 * The kinds that can be added after a line. Adding a LINE where something
 * already follows puts it in between.
 */
export function kindsAllowedAfter(
  tree: LineTree,
  parentId: string | null,
): ConversationLineKind[] {
  if (parentId === null) return ["LINE"];
  const parent = tree.byId.get(parentId);
  if (!parent || parent.kind === "ENDING" || parent.kind === "JUMP") return [];
  const [follower] = childrenOf(tree, parentId);
  if (parent.kind === "REPLY") {
    return follower ? ["LINE"] : ["LINE", "ENDING", "JUMP"];
  }
  if (!follower) return ["REPLY", "LINE", "ENDING", "JUMP"];
  return follower.kind === "REPLY" ? ["REPLY", "LINE"] : ["LINE"];
}

/**
 * The kinds a line already in the tree could be instead, for a new line that
 * is still empty: what its place allows, given what is beside and under it.
 */
export function kindsInPlaceOf(
  tree: LineTree,
  line: ConversationLine,
): ConversationLineKind[] {
  const alone = childrenOf(tree, line.parentId).length === 1;
  if (!alone || childrenOf(tree, line.id).length > 0) return [line.kind];
  const without = new Map(tree.children);
  without.delete(line.parentId);
  return kindsAllowedAfter(
    { byId: tree.byId, children: without },
    line.parentId,
  );
}

/** Numbers siblings by their place, for those whose number changes. */
function ordered(
  siblings: readonly { id: string; sortOrder: number }[],
): ConversationLineInput[] {
  return siblings.flatMap(({ id, sortOrder }, index) =>
    sortOrder === index ? [] : [{ id, sortOrder: index }],
  );
}

/** The change that adds a line at a place. */
export function addLineChange(
  tree: LineTree,
  line: Omit<ConversationLineInput, "parentId" | "sortOrder"> & {
    kind: ConversationLineKind;
  },
  place: LinePlace,
): ConversationLineChange {
  const siblings = childrenOf(tree, place.parentId);
  if (line.kind === "REPLY" || place.parentId === null) {
    const after = siblings.findIndex((s) => s.id === place.afterId);
    const index = after === -1 ? siblings.length : after + 1;
    const others = [
      ...siblings.slice(0, index),
      { id: line.id, sortOrder: index },
      ...siblings.slice(index),
    ];
    return {
      lines: [
        { ...line, parentId: place.parentId, sortOrder: index },
        ...ordered(others),
      ],
    };
  }
  // What followed the parent now follows the new line.
  return {
    lines: [
      { ...line, parentId: place.parentId, sortOrder: 0 },
      ...siblings.map(({ id }) => ({ id, parentId: line.id })),
    ],
  };
}

/** The change that moves a line to an index among its siblings, if it moves. */
export function moveLineChange(
  tree: LineTree,
  id: string,
  toIndex: number,
): ConversationLineChange | null {
  const line = tree.byId.get(id);
  if (!line) return null;
  const siblings = [...childrenOf(tree, line.parentId)];
  const from = siblings.indexOf(line);
  if (toIndex === from || toIndex < 0 || toIndex >= siblings.length) {
    return null;
  }
  siblings.splice(from, 1);
  siblings.splice(toIndex, 0, line);
  return { lines: ordered(siblings) };
}

/** What Enter or Ctrl+Enter does next: write a new line, or go to one. */
export type NextStep =
  | { kind: "add"; line: "LINE" | "REPLY"; place: LinePlace }
  | { kind: "go"; lineId: string };

/** The reply a line belongs to: itself, or the nearest one above it. */
function enclosingReply(
  tree: LineTree,
  id: string,
): ConversationLine | undefined {
  const line = tree.byId.get(id);
  if (line?.kind === "REPLY") return line;
  return ancestorsOf(tree, id).find((above) => above.kind === "REPLY");
}

/**
 * Where Enter goes from a finished line: to what follows it, or to a new line
 * of the natural kind. A reply comes after a line and an answer after a
 * reply. After an ending, the next reply beside the one that led to it.
 */
export function stepAfter(tree: LineTree, id: string): NextStep | null {
  const line = tree.byId.get(id);
  if (!line || line.kind === "JUMP") return null;
  if (line.kind === "ENDING") {
    const reply = enclosingReply(tree, id);
    if (!reply) return null;
    const siblings = childrenOf(tree, reply.parentId);
    const next = siblings[siblings.indexOf(reply) + 1];
    return next ? { kind: "go", lineId: next.id } : anotherReply(tree, id);
  }
  const [follower] = childrenOf(tree, id);
  if (follower) return { kind: "go", lineId: follower.id };
  return {
    kind: "add",
    line: line.kind === "REPLY" ? "LINE" : "REPLY",
    place: { parentId: id },
  };
}

/**
 * Where Ctrl+Enter goes: a new reply beside the one the line belongs to, or
 * a reply to the line itself when it is not under a reply.
 */
export function anotherReply(tree: LineTree, id: string): NextStep | null {
  const reply = enclosingReply(tree, id);
  if (reply) {
    return {
      kind: "add",
      line: "REPLY",
      place: { parentId: reply.parentId, afterId: reply.id },
    };
  }
  return kindsAllowedAfter(tree, id).includes("REPLY")
    ? { kind: "add", line: "REPLY", place: { parentId: id } }
    : null;
}

/**
 * Who most likely says a new LINE after `parentId`: whoever spoke before the
 * reply it answers, or, right after another line, the other person in the
 * exchange.
 */
export function likelySpeaker(
  tree: LineTree,
  parentId: string | null,
): QuestEntityRef | null {
  if (parentId === null) return childrenOf(tree, null)[0]?.speaker ?? null;
  const parent = tree.byId.get(parentId);
  const before = ancestorsOf(tree, parentId).filter((l) => l.kind === "LINE");
  if (parent?.kind !== "LINE") return before[0]?.speaker ?? null;
  const other = before.find(
    (line) => line.speaker && line.speaker.id !== parent.speaker?.id,
  );
  return other?.speaker ?? parent.speaker;
}

/** What deleting a line takes with it. */
export interface Deletion {
  /** Every line that goes, the deleted one included. */
  ids: ReadonlySet<string>;
  /** How many lines of each kind go besides the deleted one. */
  under: Record<ConversationLineKind, number>;
  /** Jumps from elsewhere that go because their line does. */
  jumpsHere: number;
}

export function deletionOf(tree: LineTree, id: string): Deletion {
  const branch = branchOf(tree, id);
  const ids = new Set(branch.map((line) => line.id));
  const under = { LINE: 0, REPLY: 0, ENDING: 0, JUMP: 0 };
  for (const line of branch.slice(1)) under[line.kind] += 1;
  const jumps = [...tree.byId.values()].filter(
    (line) =>
      line.goesToId !== null && ids.has(line.goesToId) && !ids.has(line.id),
  );
  for (const jump of jumps) ids.add(jump.id);
  return { ids, under, jumpsHere: jumps.length };
}

const COUNT_WORDS: Record<ConversationLineKind, [one: string, many: string]> = {
  REPLY: ["reply", "replies"],
  LINE: ["line", "lines"],
  ENDING: ["ending", "endings"],
  JUMP: ["jump", "jumps"],
};

/** "1 reply, 2 lines, and 1 ending"; empty when nothing goes. */
export function countLines(
  counts: Record<ConversationLineKind, number>,
): string {
  const parts = (["REPLY", "LINE", "ENDING", "JUMP"] as const)
    .filter((kind) => counts[kind] > 0)
    .map((kind) => {
      const [one, many] = COUNT_WORDS[kind];
      return `${counts[kind]} ${counts[kind] === 1 ? one : many}`;
    });
  return joinWords(parts);
}

/** "a", "a and b", "a, b, and c". */
export function joinWords(words: readonly string[]): string {
  if (words.length <= 2) return words.join(" and ");
  return `${words.slice(0, -1).join(", ")}, and ${words.at(-1)}`;
}

/** Spoken text in quotation marks, unless the author typed their own. */
export function quoted(text: string): string {
  return /^["“«]/.test(text.trim()) ? text : `“${text}”`;
}
