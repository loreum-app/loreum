import type {
  CheckOutcome,
  ConversationLine,
  ConversationLineChange,
  ConversationLineInput,
  ConversationLineKind,
  QuestEntityRef,
} from "@loreum/types";
import { factUses, type FactLookup } from "./story-facts";

/*
 * The tree of a conversation's lines, and the changes an editor makes to it.
 * Every function is pure: one that changes the tree returns the
 * ConversationLineChange that does it, and applyLineChange shows the result
 * before the API answers. The rules are in
 * docs/superpowers/specs/2026-12-23-quests-and-dialogue.md: replies follow a
 * LINE, and otherwise one line of another kind follows a LINE or REPLY, or each
 * outcome of a CHECK. SECTIONs hold LINEs.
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

/** Finds the records a change names. */
export interface LineLookups {
  speakerOf: (id: string) => QuestEntityRef | null;
  factOf: FactLookup;
}

/** A line as it is once an input saves. */
export function changedLine(
  line: ConversationLine,
  input: ConversationLineInput,
  { speakerOf, factOf }: LineLookups,
): ConversationLine {
  // Conditions in words, from an old draft, show once the API has read them.
  const { speakerId, conditions, outcomes, onlyIf, makesTrue, ...fields } =
    input;
  const moved =
    input.parentId !== undefined && input.parentId !== line.parentId;
  return {
    ...line,
    // A line moved away from a check no longer follows its pass or fail.
    ...(moved && { outcome: null }),
    ...fields,
    ...(speakerId !== undefined && {
      speaker: speakerId === null ? null : speakerOf(speakerId),
    }),
    ...(conditions && { conditions: factUses(conditions, factOf) }),
    ...(outcomes && { outcomes: factUses(outcomes, factOf) }),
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
  lookups: LineLookups,
): ConversationLine[] {
  const byId = new Map(lines.map((line) => [line.id, line]));
  for (const input of change.lines ?? []) {
    const current = byId.get(input.id);
    if (current) {
      byId.set(input.id, changedLine(current, input, lookups));
    } else if (input.kind) {
      const empty: ConversationLine = {
        id: input.id,
        kind: input.kind,
        parentId: null,
        sortOrder: 0,
        text: "",
        speaker: null,
        direction: null,
        conditions: [],
        outcomes: [],
        goesToId: null,
        difficulty: null,
        outcome: null,
      };
      byId.set(input.id, changedLine(empty, input, lookups));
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
  /** Which outcome it follows, when the parent is a CHECK. */
  outcome?: CheckOutcome;
}

/** What follows a line or, after a CHECK, one of its outcomes. */
export function followersAt(
  tree: LineTree,
  { parentId, outcome }: LinePlace,
): readonly ConversationLine[] {
  const children = childrenOf(tree, parentId);
  return outcome
    ? children.filter((line) => line.outcome === outcome)
    : children;
}

/** The parts of a conversation: its sections, or lines outside any. */
export function sectionsOf(tree: LineTree): {
  openings: readonly ConversationLine[];
  sections: readonly ConversationLine[];
} {
  const top = childrenOf(tree, null);
  return {
    openings: top.filter((line) => line.kind !== "SECTION"),
    sections: top.filter((line) => line.kind === "SECTION"),
  };
}

/** Whether lines beside each other here are alternatives, tried in order. */
export const holdsAlternatives = (tree: LineTree, parentId: string | null) =>
  parentId === null || tree.byId.get(parentId)?.kind === "SECTION";

/**
 * The kinds that can be added at a place. Adding a LINE or a CHECK where
 * something already follows puts it in between.
 */
export function kindsAllowedAt(
  tree: LineTree,
  place: LinePlace,
): ConversationLineKind[] {
  const { parentId, outcome } = place;
  if (holdsAlternatives(tree, parentId)) return ["LINE"];
  const parent = tree.byId.get(parentId ?? "");
  if (!parent || parent.kind === "ENDING" || parent.kind === "JUMP") return [];
  if (parent.kind === "CHECK" && !outcome) return [];
  const [follower] = followersAt(tree, place);
  if (follower?.kind === "REPLY") return ["REPLY", "LINE"];
  if (follower) return ["LINE", "CHECK"];
  return parent.kind === "LINE"
    ? ["REPLY", "LINE", "CHECK", "JUMP", "ENDING"]
    : ["LINE", "CHECK", "JUMP", "ENDING"];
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
  const siblings = followersAt(tree, place);
  if (line.kind === "REPLY" || holdsAlternatives(tree, place.parentId)) {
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
  // What followed the parent now follows the new line, or its pass.
  return {
    lines: [
      {
        ...line,
        parentId: place.parentId,
        sortOrder: place.outcome === "FAIL" ? 1 : 0,
        ...(place.outcome && { outcome: place.outcome }),
      },
      ...siblings.map(({ id }) => ({
        id,
        parentId: line.id,
        ...(line.kind === "CHECK" && { outcome: "PASS" as const }),
      })),
    ],
  };
}

/**
 * The change that puts a reply before or after any other reply, taking what
 * follows it along, or null when it can't go there or stays where it is.
 * Lines that are alternatives move only among each other.
 */
export function moveBesideChange(
  tree: LineTree,
  id: string,
  besideId: string,
  side: "before" | "after",
): ConversationLineChange | null {
  const line = tree.byId.get(id);
  const beside = tree.byId.get(besideId);
  if (!line || !beside || line.kind !== beside.kind) return null;
  if (branchOf(tree, id).some((under) => under.id === besideId)) return null;
  const { parentId } = beside;
  const stays = parentId === line.parentId;
  if (!stays && line.kind !== "REPLY") return null;
  const siblings = childrenOf(tree, parentId).filter((s) => s.id !== id);
  const at = siblings.indexOf(beside) + (side === "after" ? 1 : 0);
  if (stays) return moveLineChange(tree, id, at);
  const placed = [
    ...siblings.slice(0, at),
    { id, sortOrder: at },
    ...siblings.slice(at),
  ];
  return { lines: [{ id, parentId, sortOrder: at }, ...ordered(placed)] };
}

/**
 * The change that makes a reply the last reply to another line, taking what
 * follows it along, or null when it can't answer that line.
 */
export function moveUnderChange(
  tree: LineTree,
  id: string,
  parentId: string,
): ConversationLineChange | null {
  const reply = tree.byId.get(id);
  if (reply?.kind !== "REPLY" || reply.parentId === parentId) return null;
  if (tree.byId.get(parentId)?.kind !== "LINE") return null;
  if (!kindsAllowedAt(tree, { parentId }).includes("REPLY")) return null;
  if (branchOf(tree, id).some((under) => under.id === parentId)) return null;
  const last = childrenOf(tree, parentId).at(-1);
  return {
    lines: [{ id, parentId, sortOrder: last ? last.sortOrder + 1 : 0 }],
  };
}

/** Puts the lines outside any section into a section, which gives them a name. */
export function nameStartChange(
  tree: LineTree,
  sectionId: string,
  text: string,
): ConversationLineChange {
  const { openings, sections } = sectionsOf(tree);
  const first = Math.min(0, ...sections.map((section) => section.sortOrder));
  return {
    lines: [
      {
        id: sectionId,
        kind: "SECTION",
        text,
        parentId: null,
        sortOrder: first - 1,
      },
      ...openings.map(({ id }) => ({ id, parentId: sectionId })),
    ],
  };
}

/**
 * Moves a line and everything under it into a section of its own, and goes to
 * that section from where the line was.
 */
export function makeSectionChange(
  tree: LineTree,
  lineId: string,
  { sectionId, jumpId }: { sectionId: string; jumpId: string },
): ConversationLineChange | null {
  const line = tree.byId.get(lineId);
  if (line?.kind !== "LINE" || holdsAlternatives(tree, line.parentId)) {
    return null;
  }
  const last = Math.max(...childrenOf(tree, null).map((l) => l.sortOrder));
  return {
    lines: [
      {
        id: sectionId,
        kind: "SECTION",
        parentId: null,
        sortOrder: last + 1,
      },
      { id: lineId, parentId: sectionId, sortOrder: 0 },
      {
        id: jumpId,
        kind: "JUMP",
        parentId: line.parentId,
        sortOrder: line.sortOrder,
        goesToId: sectionId,
        ...(line.outcome && { outcome: line.outcome }),
      },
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

/**
 * The change that moves a line up or down past the next one beside it.
 * Sections pass sections, and lines outside any section pass each other.
 */
export function stepLineChange(
  tree: LineTree,
  id: string,
  by: -1 | 1,
): ConversationLineChange | null {
  const line = tree.byId.get(id);
  if (!line) return null;
  const group = besideLine(tree, line);
  const next = group[group.indexOf(line) + by];
  if (!next) return null;
  return moveBesideChange(tree, id, next.id, by === 1 ? "after" : "before");
}

/** The lines a line can change places with, itself included. */
export function besideLine(
  tree: LineTree,
  line: ConversationLine,
): readonly ConversationLine[] {
  return childrenOf(tree, line.parentId).filter(
    (other) => other.kind === line.kind,
  );
}

/** The nearest line above that offers replies, which play returns to. */
export function repliesAbove(
  tree: LineTree,
  id: string,
): ConversationLine | null {
  return (
    ancestorsOf(tree, id).find(
      (line) =>
        line.kind === "LINE" && childrenOf(tree, line.id)[0]?.kind === "REPLY",
    ) ?? null
  );
}

/** What Enter or Ctrl+Enter does next: write a new line, or go to one. */
export type NextStep =
  | { kind: "add"; line: "LINE" | "REPLY"; place: LinePlace }
  | { kind: "go"; lineId: string };

/**
 * Where Ctrl+Enter goes from a finished line: to what follows it, or to a new
 * line of the natural kind. A reply comes after a line and an answer after a
 * reply.
 */
export function stepAfter(tree: LineTree, id: string): NextStep | null {
  const line = tree.byId.get(id);
  if (!line) return null;
  const [follower] = childrenOf(tree, id);
  if (follower) return { kind: "go", lineId: follower.id };
  if (line.kind === "LINE") return anotherReply(tree, id);
  if (line.kind === "REPLY" || line.kind === "SECTION") {
    return { kind: "add", line: "LINE", place: { parentId: id } };
  }
  return null;
}

/**
 * Where Enter goes: a new reply to a line, or one beside the reply a line of
 * another kind belongs to.
 */
export function anotherReply(tree: LineTree, id: string): NextStep | null {
  const line = tree.byId.get(id);
  if (
    line?.kind === "LINE" &&
    kindsAllowedAt(tree, { parentId: id }).includes("REPLY")
  ) {
    return { kind: "add", line: "REPLY", place: { parentId: id } };
  }
  const reply =
    line?.kind === "REPLY"
      ? line
      : ancestorsOf(tree, id).find((above) => above.kind === "REPLY");
  return reply
    ? {
        kind: "add",
        line: "REPLY",
        place: { parentId: reply.parentId, afterId: reply.id },
      }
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
  if (parentId === null || holdsAlternatives(tree, parentId)) {
    return speakersIn(tree)[0] ?? null;
  }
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
  const under = {
    LINE: 0,
    REPLY: 0,
    ENDING: 0,
    JUMP: 0,
    CHECK: 0,
    SECTION: 0,
  };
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
  ENDING: ["outcome", "outcomes"],
  JUMP: ["jump", "jumps"],
  CHECK: ["check", "checks"],
  SECTION: ["section", "sections"],
};

/** "1 reply, 2 lines, and 1 outcome"; empty when nothing goes. */
export function countLines(
  counts: Record<ConversationLineKind, number>,
): string {
  const parts = (["REPLY", "LINE", "CHECK", "ENDING", "JUMP"] as const)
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
