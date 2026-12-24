/**
 * Plays a quest or a single conversation, one choice at a time. The person
 * picks replies, choices, and ways on; lines, cards, and endings between two
 * picks play by themselves.
 *
 * Every function is pure. A play-through is a PlayState, and each choice
 * returns a new one that keeps the state before it, so going back one step
 * returns to exactly what was true then. Starting again is startPlay.
 *
 * Conditions are about story facts (see story-facts.ts). A fact that something
 * in the world changes is tracked: an option that needs it is closed until its
 * conditions hold. Any other, such as "Persuasion 14 or higher", is decided by
 * the game, whatever its starting value. An option that needs it stays open and
 * shows the condition as a note. Where it settles which line comes next, the
 * person says whether it holds.
 *
 * What can follow a line or a card is decided by whatFollows, jumpLandsAt,
 * leadsAfterEnding, leadsOtherwise, and offeredPaths, which the story checker
 * uses too.
 *
 * The input types name only the fields used here, so the API's quests and
 * conversations can be passed as they are.
 */

import {
  anyValue,
  applyOutcome,
  conditionHolds,
  factPhrase,
  type FactCondition,
  type FactOutcome,
  type FactRef,
  type FactValue,
} from "./story-facts";

export interface PlayLine {
  id: string;
  parentId: string | null;
  sortOrder: number;
  kind: "LINE" | "REPLY" | "ENDING" | "JUMP" | "CHECK" | "SECTION";
  text: string;
  conditions: readonly FactCondition[];
  outcomes: readonly FactOutcome[];
  /** The LINE or SECTION a JUMP continues at. */
  goesToId: string | null;
  /** Whether a line that follows a CHECK follows a pass or a fail. */
  outcome: "PASS" | "FAIL" | null;
}

export interface PlayConversation {
  id: string;
  lines: readonly PlayLine[];
}

export interface PlayNode {
  id: string;
  kind: "STEP" | "CHOICE" | "CONVERSATION" | "ENDING";
  title: string;
  x: number;
  y: number;
  conversation: { id: string } | null;
  outcomes: readonly FactOutcome[];
}

export interface PlayPath {
  id: string | null;
  fromNodeId: string;
  toNodeId: string | null;
  label: string;
  conditions: readonly FactCondition[];
  outcomes: readonly FactOutcome[];
  sortOrder: number;
  endingLineId: string | null;
}

/** What to play. */
export type PlaySource = (
  | { conversation: PlayConversation }
  | {
      quest: { nodes: readonly PlayNode[]; paths: readonly PlayPath[] };
      /** Every conversation the quest's cards use. */
      conversations: readonly PlayConversation[];
    }
) & {
  /**
   * Ids of the facts that other quests and conversations of the world change.
   * They are tracked, though nothing in this play-through changes them.
   */
  changedElsewhere?: readonly string[];
};

export interface IndexedConversation {
  lines: ReadonlyMap<string, PlayLine>;
  /** Children in order, by parent; the opening lines are under null. */
  children: ReadonlyMap<string | null, readonly PlayLine[]>;
  /** The lines that offer replies. */
  withReplies: ReadonlySet<string>;
}

/** A source prepared for playing; make one with playScript. */
export interface PlayScript {
  /** Set when a single conversation is played. */
  conversationId: string | null;
  conversations: ReadonlyMap<string, IndexedConversation>;
  nodes: ReadonlyMap<string, PlayNode>;
  /** Paths in order, by the card they leave. */
  paths: ReadonlyMap<string, readonly PlayPath[]>;
  /** Where a quest can start: more than one when the person must say. */
  startNodeIds: readonly string[];
  /** The ids of the facts that something changes. */
  tracked: ReadonlySet<string>;
}

/** One thing that happened, in the order it did. */
export type PlayEntry =
  | { kind: "card"; nodeId: string }
  | {
      kind: "line" | "reply";
      conversationId: string;
      lineId: string;
      text: string;
      /** The line's conditions that are notes, in words. */
      notes: readonly string[];
    }
  | {
      kind: "ending";
      conversationId: string;
      lineId: string;
      text: string;
    }
  | { kind: "choice"; nodeId: string; text: string }
  | { kind: "check"; lineId: string; outcome: "PASS" | "FAIL" }
  /** The person said whether a condition holds that the game decides. */
  | { kind: "decision"; text: string; holds: boolean }
  /** A fact whose value changed. */
  | { kind: "fact"; fact: FactRef; value: FactValue };

/** Why a play-through stopped. */
export type PlayResult =
  | { kind: "quest-ending"; nodeId: string }
  /** A conversation played by itself reached an ending. */
  | { kind: "conversation-ending"; lineId: string }
  /** The quest doesn't say yet where this ending of a conversation leads. */
  | { kind: "unconnected-ending"; lineId: string; nodeId: string }
  /** Nothing follows this line, or this card when `lineId` is null. */
  | { kind: "nothing-follows"; lineId: string | null; nodeId: string | null }
  /** Only lines whose conditions don't hold could come next. */
  | { kind: "closed"; missing: readonly string[] }
  /** The same line or card would come round for ever without a choice. */
  | { kind: "circle"; lineId: string | null; nodeId: string | null }
  /** There are no cards or lines to play. */
  | { kind: "empty" };

/** Where the person is. */
export type PlayPosition =
  | { kind: "starts"; nodeIds: readonly string[] }
  /** At a step or a choice. */
  | { kind: "card"; nodeId: string }
  /** Choosing a reply to a line, or to nothing when `lineId` is null. */
  | {
      kind: "replies";
      nodeId: string | null;
      conversationId: string;
      lineId: string | null;
    }
  /** Saying whether a skill check passed. */
  | {
      kind: "check";
      nodeId: string | null;
      conversationId: string;
      lineId: string;
    }
  /**
   * Saying whether a condition holds that settles which line comes next, after
   * `lineId` or at the start for null. `outcome` is that of the check just
   * made, and `decided` what the person said of the lines' other conditions.
   */
  | {
      kind: "decide";
      nodeId: string | null;
      conversationId: string;
      lineId: string | null;
      outcome: "PASS" | "FAIL" | null;
      condition: FactCondition;
      decided: readonly Decision[];
    }
  | { kind: "finished"; result: PlayResult };

export interface Decision {
  condition: FactCondition;
  holds: boolean;
}

/** A fact with its value at a point of a play-through. */
export interface FactNow {
  fact: FactRef;
  value: FactValue;
}

export interface PlayState {
  position: PlayPosition;
  /** The facts that changed, by id, in the order they first did. */
  facts: ReadonlyMap<string, FactNow>;
  transcript: readonly PlayEntry[];
  /** The state before the latest choice; null at the start. */
  previous: PlayState | null;
}

export interface PlayCondition {
  /** The condition in words. */
  text: string;
  /** Tracked conditions close an option; the rest are notes. */
  tracked: boolean;
}

export interface PlayOption {
  /** Identifies the option to choosePlayOption. */
  key: string;
  kind:
    | "start"
    | "continue"
    | "choice"
    | "reply"
    /** Whether a check passed; the key is the outcome. */
    | "outcome"
    /** Whether a condition holds; the key is TRUE or FALSE. */
    | "decision"
    /** Back to the replies above these. */
    | "back"
    /** Out of a conversation, to where its card leads. */
    | "leave";
  /** Empty for every kind but "start", "choice", and "reply". */
  label: string;
  /** Conditions that don't hold, notes included. */
  unmet: readonly PlayCondition[];
  /** Whether it can be chosen: no unmet condition is tracked. */
  open: boolean;
  /** The person has chosen this before in this play-through. */
  chosenBefore: boolean;
}

const inOrder = (a: { sortOrder: number }, b: { sortOrder: number }) =>
  a.sortOrder - b.sortOrder;

function groupBy<K, T>(items: Iterable<T>, keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

export function indexConversation(
  conversation: PlayConversation,
): IndexedConversation {
  return {
    lines: new Map(conversation.lines.map((line) => [line.id, line])),
    children: groupBy(
      [...conversation.lines].sort(inOrder),
      (line) => line.parentId,
    ),
    withReplies: new Set(
      conversation.lines.flatMap(({ kind, parentId }) =>
        kind === "REPLY" && parentId !== null ? [parentId] : [],
      ),
    ),
  };
}

/**
 * The cards a quest can start at: those no other card leads to, from left to
 * right. A card with no paths at all is one the author hasn't connected yet,
 * so it counts only when there is nothing else. When every card has a path to
 * it, the quest starts at the leftmost.
 */
function findStarts(
  nodes: readonly PlayNode[],
  paths: readonly PlayPath[],
): string[] {
  const placed = [...nodes].sort((a, b) => a.x - b.x || a.y - b.y);
  const ledTo = new Set(
    paths.filter((p) => p.toNodeId !== p.fromNodeId).map((p) => p.toNodeId),
  );
  const leaving = new Set(
    paths.filter((p) => p.toNodeId !== null).map((p) => p.fromNodeId),
  );
  const entries = placed.filter((node) => !ledTo.has(node.id));
  const connected = entries.filter((node) => leaving.has(node.id));
  if (connected.length > 0) return connected.map((node) => node.id);
  const first = entries[0] ?? placed[0];
  return first ? [first.id] : [];
}

/** Prepares a quest or a conversation for playing. */
export function playScript(source: PlaySource): PlayScript {
  const single = "conversation" in source;
  const conversations = single ? [source.conversation] : source.conversations;
  const nodes = single ? [] : source.quest.nodes;
  const paths = single ? [] : source.quest.paths;
  const changed = [
    ...conversations.flatMap((conversation) => conversation.lines),
    ...nodes,
    ...paths,
  ].flatMap((part) => part.outcomes.map((outcome) => outcome.fact.id));
  return {
    conversationId: single ? source.conversation.id : null,
    conversations: new Map(
      conversations.map((c) => [c.id, indexConversation(c)]),
    ),
    nodes: new Map(nodes.map((node) => [node.id, node])),
    paths: groupBy([...paths].sort(inOrder), (path) => path.fromNodeId),
    startNodeIds: findStarts(nodes, paths),
    tracked: new Set([...changed, ...(source.changedElsewhere ?? [])]),
  };
}

/** The conditions that don't hold, in the order they are written. */
function unmetConditions(
  script: PlayScript,
  facts: ReadonlyMap<string, FactNow>,
  conditions: readonly FactCondition[],
): PlayCondition[] {
  return conditions
    .filter((condition) => {
      const { fact } = condition;
      const value = facts.get(fact.id)?.value ?? fact.startValue;
      return !conditionHolds(value, condition);
    })
    .map((condition) => ({
      text: factPhrase(condition),
      tracked: script.tracked.has(condition.fact.id),
    }));
}

const noteTexts = (conditions: readonly PlayCondition[]) =>
  conditions.filter((c) => !c.tracked).map((c) => c.text);

/** The nearest line above a line that offers replies. */
export function repliesAbove(
  conversation: IndexedConversation,
  lineId: string | null,
): string | null {
  const seen = new Set<string>();
  let id = conversation.lines.get(lineId ?? "")?.parentId ?? null;
  while (id !== null && !seen.has(id)) {
    if (offersReplies(conversation, id)) return id;
    seen.add(id);
    id = conversation.lines.get(id)?.parentId ?? null;
  }
  return null;
}

const offersReplies = (conversation: IndexedConversation, lineId: string) =>
  conversation.withReplies.has(lineId);

/**
 * Where a conversation starts: null for the lines without a parent, or its
 * first section when there are none.
 */
export function startOf(conversation: IndexedConversation): string | null {
  const top = conversation.children.get(null) ?? [];
  if (top.some((line) => line.kind !== "SECTION")) return null;
  return top[0]?.id ?? null;
}

/** Where a card leads when its conversation ends in no way it names. */
export const leadsOtherwise = (script: PlayScript, nodeId: string | null) =>
  script.paths.get(nodeId ?? "")?.find((path) => path.endingLineId === null)
    ?.toNodeId ?? null;

/** Where a card leads when its conversation reaches an ending. */
export const leadsAfterEnding = (
  script: PlayScript,
  nodeId: string,
  endingId: string,
) =>
  script.paths.get(nodeId)?.find((path) => path.endingLineId === endingId)
    ?.toNodeId ?? leadsOtherwise(script, nodeId);

/** The ways on a card offers: every option of a choice, and a step's one path. */
export function offeredPaths(
  script: PlayScript,
  node: PlayNode,
): readonly PlayPath[] {
  const paths = script.paths.get(node.id) ?? [];
  if (node.kind === "CHOICE") return paths;
  // A step whose path leads nowhere yet offers nothing.
  return paths.slice(0, 1).filter((path) => path.toNodeId !== null);
}

/** What comes after a line, or at the start for null. */
export type Following =
  /** The person picks one of these. */
  | { kind: "replies"; replies: readonly PlayLine[] }
  /** The first whose conditions hold is next. */
  | { kind: "lines"; lines: readonly PlayLine[] }
  | { kind: "nothing" };

/** After a check, `outcome` says which way it went. */
export function whatFollows(
  conversation: IndexedConversation,
  afterId: string | null,
  outcome: "PASS" | "FAIL" | null = null,
): Following {
  const next = (conversation.children.get(afterId) ?? []).filter(
    (line) =>
      line.kind !== "SECTION" &&
      (line.outcome === null || line.outcome === outcome),
  );
  const replies = next.filter((line) => line.kind === "REPLY");
  if (replies.length > 0) return { kind: "replies", replies };
  return next.length > 0 ? { kind: "lines", lines: next } : { kind: "nothing" };
}

/** Where a jump continues; null when its line is gone. */
export const jumpLandsAt = (
  conversation: IndexedConversation,
  jump: PlayLine,
): PlayLine | null => conversation.lines.get(jump.goesToId ?? "") ?? null;

/** Whether `ancestorId` is on the way from the line up to its opening line. */
function isAbove(
  lines: ReadonlyMap<string, PlayLine>,
  line: PlayLine,
  ancestorId: string,
): boolean {
  const seen = new Set<string>();
  let parentId = line.parentId;
  while (parentId !== null && !seen.has(parentId)) {
    if (parentId === ancestorId) return true;
    seen.add(parentId);
    parentId = lines.get(parentId)?.parentId ?? null;
  }
  return false;
}

function jumpsBackToReplies(
  conversation: IndexedConversation,
  jump: PlayLine,
): boolean {
  const { goesToId } = jump;
  return (
    goesToId !== null &&
    isAbove(conversation.lines, jump, goesToId) &&
    offersReplies(conversation, goesToId)
  );
}

/**
 * Whether a jump goes back to the replies of a line above it. The line has
 * been said by then, so it isn't said again.
 */
export function returnsToReplies(
  lines: readonly PlayLine[],
  jumpId: string,
): boolean {
  const conversation = indexConversation({ id: "", lines });
  const jump = conversation.lines.get(jumpId);
  return jump !== undefined && jumpsBackToReplies(conversation, jump);
}

/**
 * How often a line or card may come round without a choice in between before
 * the play-through stops. A line that adds to a number can come round with a
 * new value each time.
 */
const MOST_ROUNDS = 1000;

/** Where following lines led: a state that waits or stopped, or a card. */
type Followed = { state: PlayState } | { toNodeId: string };

/**
 * One play-through moving on by itself until it needs a choice or stops. It
 * holds its own copies of the facts and transcript, so no earlier state
 * changes.
 */
class Run {
  private readonly facts: Map<string, FactNow>;
  private readonly transcript: PlayEntry[];
  /**
   * The lines and cards reached since the latest choice, each with every
   * fact's value then. Coming to one again with the same values would repeat
   * for ever.
   */
  private readonly reached = new Set<string>();
  private readonly rounds = new Map<string, number>();

  constructor(
    private readonly script: PlayScript,
    private readonly from: PlayState | null,
  ) {
    this.facts = new Map(from?.facts);
    this.transcript = [...(from?.transcript ?? [])];
  }

  record(entry: PlayEntry): void {
    this.transcript.push(entry);
  }

  apply(outcomes: readonly FactOutcome[]): void {
    for (const outcome of outcomes) {
      const { fact } = outcome;
      const before = this.facts.get(fact.id)?.value ?? fact.startValue;
      const value = applyOutcome(before, outcome);
      if (value === before) continue;
      this.facts.set(fact.id, { fact, value });
      this.record({ kind: "fact", fact, value });
    }
  }

  stopAt(position: PlayPosition): PlayState {
    return {
      position,
      facts: this.facts,
      transcript: this.transcript,
      previous: this.from,
    };
  }

  finish(result: PlayResult): PlayState {
    return this.stopAt({ kind: "finished", result });
  }

  /** Arrives at a card, and plays on through conversations to the next stop. */
  enterNode(toNodeId: string | null, fromNodeId: string | null): PlayState {
    let next = toNodeId;
    let from = fromNodeId;
    for (;;) {
      const node = next === null ? undefined : this.script.nodes.get(next);
      if (!node) {
        return this.finish({
          kind: "nothing-follows",
          lineId: null,
          nodeId: from,
        });
      }
      if (this.comesRound(node.id)) {
        return this.finish({ kind: "circle", lineId: null, nodeId: node.id });
      }
      this.record({ kind: "card", nodeId: node.id });
      this.apply(node.outcomes);
      if (node.kind === "ENDING") {
        return this.finish({ kind: "quest-ending", nodeId: node.id });
      }
      if (node.kind !== "CONVERSATION") return this.waitAtCard(node);
      const followed = this.follow(node.conversation?.id ?? "", null, node.id);
      if ("state" in followed) return followed.state;
      next = followed.toNodeId;
      from = node.id;
    }
  }

  private waitAtCard(node: PlayNode): PlayState {
    return offeredPaths(this.script, node).length > 0
      ? this.stopAt({ kind: "card", nodeId: node.id })
      : this.finish({
          kind: "nothing-follows",
          lineId: null,
          nodeId: node.id,
        });
  }

  /**
   * Plays what follows a line, or the start after null, until a choice is
   * needed or the conversation stops. After a check, `outcome` says which way
   * it went, and `alreadyDecided` what the person said of the conditions of the
   * lines that could come first. In a quest, an ending that leads to a card returns that card.
   */
  follow(
    conversationId: string,
    afterId: string | null,
    nodeId: string | null,
    outcome: "PASS" | "FAIL" | null = null,
    alreadyDecided: readonly Decision[] = [],
  ): Followed {
    const conversation =
      this.script.conversations.get(conversationId) ??
      indexConversation({ id: conversationId, lines: [] });
    let parentId = afterId ?? startOf(conversation);
    let decided = alreadyDecided;
    for (;;) {
      const following = whatFollows(conversation, parentId, outcome);
      if (following.kind === "replies") {
        return {
          state: this.stopAt({
            kind: "replies",
            nodeId,
            conversationId,
            lineId: parentId,
          }),
        };
      }
      const children = following.kind === "lines" ? following.lines : [];
      const { next, undecided } = this.firstThatHolds(children, decided);
      if (undecided) {
        return {
          state: this.stopAt({
            kind: "decide",
            nodeId,
            conversationId,
            lineId: parentId,
            outcome,
            condition: undecided,
            decided,
          }),
        };
      }
      // Something is said, and the game may decide otherwise after it.
      const decidedHere = decided;
      decided = [];
      if (!next) {
        const lineId = this.repliesToReturnTo(conversation, parentId, nodeId);
        if (children.length === 0 && lineId !== null) {
          return {
            state: this.stopAt({
              kind: "replies",
              nodeId,
              conversationId,
              lineId,
            }),
          };
        }
        const toNodeId = leadsOtherwise(this.script, nodeId);
        return children.length === 0 && toNodeId !== null
          ? { toNodeId }
          : {
              state: this.finish(
                this.whyNone(children, decidedHere, parentId, nodeId),
              ),
            };
      }
      if (next.kind === "CHECK") {
        this.apply(next.outcomes);
        return {
          state: this.stopAt({
            kind: "check",
            nodeId,
            conversationId,
            lineId: next.id,
          }),
        };
      }
      if (next.kind === "ENDING") {
        return this.leave(conversationId, next, nodeId);
      }
      let line = next;
      if (next.kind === "JUMP") {
        this.apply(next.outcomes);
        const target = jumpLandsAt(conversation, next);
        if (!target) {
          return {
            state: this.finish({
              kind: "nothing-follows",
              lineId: next.id,
              nodeId,
            }),
          };
        }
        if (jumpsBackToReplies(conversation, next) && this.wasSaid(target.id)) {
          parentId = target.id;
          continue;
        }
        if (target.kind === "SECTION") {
          if (this.comesRound(`${nodeId ?? ""}/${target.id}`)) {
            return {
              state: this.finish({
                kind: "circle",
                lineId: target.id,
                nodeId,
              }),
            };
          }
          parentId = target.id;
          continue;
        }
        line = target;
      }
      if (this.comesRound(`${nodeId ?? ""}/${line.id}`)) {
        return {
          state: this.finish({ kind: "circle", lineId: line.id, nodeId }),
        };
      }
      this.say("line", conversationId, line);
      parentId = line.id;
    }
  }

  /**
   * The replies to offer again after a line that nothing follows: those the
   * person last chose from in this conversation.
   */
  private repliesToReturnTo(
    conversation: IndexedConversation,
    lineId: string | null,
    nodeId: string | null,
  ): string | null {
    if (conversation.lines.get(lineId ?? "")?.kind !== "LINE") return null;
    for (let state = this.from; state; state = state.previous) {
      const { position } = state;
      if (
        position.kind !== "replies" &&
        position.kind !== "check" &&
        position.kind !== "decide"
      ) {
        return null;
      }
      if (position.nodeId !== nodeId) return null;
      if (position.kind === "replies") return position.lineId;
    }
    return null;
  }

  /** Records a line or a reply, and applies its outcomes. */
  say(kind: "line" | "reply", conversationId: string, line: PlayLine): void {
    this.record({
      kind,
      conversationId,
      lineId: line.id,
      text: line.text,
      notes: noteTexts(
        unmetConditions(this.script, this.facts, line.conditions),
      ),
    });
    this.apply(line.outcomes);
  }

  /**
   * The first line whose conditions hold, or the condition the person has to
   * decide before that can be said.
   */
  private firstThatHolds(
    lines: readonly PlayLine[],
    decided: readonly Decision[],
  ): { next?: PlayLine; undecided?: FactCondition } {
    for (const line of lines) {
      const held = line.conditions.map((condition) =>
        this.holds(condition, lines, decided),
      );
      if (held.includes(false)) continue;
      const open = held.indexOf(null);
      return open < 0 ? { next: line } : { undecided: line.conditions[open]! };
    }
    return {};
  }

  /**
   * Whether a condition of one of the lines holds; null when the game decides
   * and nothing the person said settles it.
   */
  private holds(
    condition: FactCondition,
    lines: readonly PlayLine[],
    decided: readonly Decision[],
  ): boolean | null {
    const { fact } = condition;
    if (this.script.tracked.has(fact.id)) {
      const value = this.facts.get(fact.id)?.value ?? fact.startValue;
      return conditionHolds(value, condition);
    }
    const onFact = lines
      .flatMap((line) => line.conditions)
      .filter((other) => other.fact.id === fact.id);
    const holding = anyValue(fact.type, onFact)
      .filter((value) =>
        decided.every(
          (said) =>
            said.condition.fact.id !== fact.id ||
            conditionHolds(value, said.condition) === said.holds,
        ),
      )
      .map((value) => conditionHolds(value, condition));
    return holding.every(Boolean) ? true : holding.some(Boolean) ? null : false;
  }

  /** The conditions of the lines that don't hold, in words, each once. */
  private missing(
    lines: readonly PlayLine[],
    decided: readonly Decision[],
  ): string[] {
    const missing = lines
      .flatMap((line) => line.conditions)
      .filter((condition) => this.holds(condition, lines, decided) === false)
      .map(factPhrase);
    return missing.filter((text, i) => missing.indexOf(text) === i);
  }

  private whyNone(
    children: readonly PlayLine[],
    decided: readonly Decision[],
    parentId: string | null,
    nodeId: string | null,
  ): PlayResult {
    if (children.length > 0) {
      return { kind: "closed", missing: this.missing(children, decided) };
    }
    if (parentId === null && nodeId === null) return { kind: "empty" };
    return { kind: "nothing-follows", lineId: parentId, nodeId };
  }

  private leave(
    conversationId: string,
    ending: PlayLine,
    nodeId: string | null,
  ): Followed {
    this.record({
      kind: "ending",
      conversationId,
      lineId: ending.id,
      text: ending.text,
    });
    this.apply(ending.outcomes);
    if (nodeId === null) {
      return {
        state: this.finish({ kind: "conversation-ending", lineId: ending.id }),
      };
    }
    const next = leadsAfterEnding(this.script, nodeId, ending.id);
    return next
      ? { toNodeId: next }
      : {
          state: this.finish({
            kind: "unconnected-ending",
            lineId: ending.id,
            nodeId,
          }),
        };
  }

  /** Whether a line was said since the person last arrived at a card. */
  private wasSaid(lineId: string): boolean {
    for (let i = this.transcript.length - 1; i >= 0; i--) {
      const entry = this.transcript[i]!;
      if (entry.kind === "card") return false;
      if (entry.kind === "line" && entry.lineId === lineId) return true;
    }
    return false;
  }

  private comesRound(place: string): boolean {
    const round = (this.rounds.get(place) ?? 0) + 1;
    this.rounds.set(place, round);
    const values = [...this.facts].map(([id, { value }]) => [id, value]);
    const key = JSON.stringify([place, values]);
    if (round > MOST_ROUNDS || this.reached.has(key)) return true;
    this.reached.add(key);
    return false;
  }
}

/** The state at the start, for a first try and for starting again. */
export function startPlay(script: PlayScript): PlayState {
  const run = new Run(script, null);
  if (script.conversationId !== null) {
    const followed = run.follow(script.conversationId, null, null);
    // Without a card there is nothing to leave to, so it always stops.
    if ("state" in followed) return followed.state;
  }
  const [first, ...others] = script.startNodeIds;
  if (first === undefined) return run.finish({ kind: "empty" });
  return others.length > 0
    ? run.stopAt({ kind: "starts", nodeIds: script.startNodeIds })
    : run.enterNode(first, null);
}

/**
 * What the person can choose now, in order, closed options included. Empty
 * once the play-through has finished.
 */
export function playOptions(
  script: PlayScript,
  state: PlayState,
): PlayOption[] {
  const { position, transcript } = state;
  const option = (
    kind: PlayOption["kind"],
    key: string,
    label: string,
    conditions: readonly FactCondition[],
    chosenBefore: boolean,
  ): PlayOption => {
    const unmet = unmetConditions(script, state.facts, conditions);
    return {
      key,
      kind,
      label,
      unmet,
      open: !unmet.some((condition) => condition.tracked),
      chosenBefore,
    };
  };
  switch (position.kind) {
    case "finished":
      return [];
    case "starts":
      return position.nodeIds.map((id) =>
        option("start", id, script.nodes.get(id)?.title ?? "", [], false),
      );
    case "card": {
      const paths = script.paths.get(position.nodeId) ?? [];
      if (script.nodes.get(position.nodeId)?.kind !== "CHOICE") {
        return paths
          .slice(0, 1)
          .map((path) =>
            option("continue", path.id ?? "0", "", path.conditions, false),
          );
      }
      return paths.map((path, index) =>
        option(
          "choice",
          path.id ?? String(index),
          path.label,
          path.conditions,
          transcript.some(
            (entry) =>
              entry.kind === "choice" &&
              entry.nodeId === position.nodeId &&
              entry.text === path.label,
          ),
        ),
      );
    }
    case "replies": {
      const conversation = script.conversations.get(position.conversationId)!;
      const replies = (conversation.children.get(position.lineId) ?? [])
        .filter((line) => line.kind === "REPLY")
        .map((line) =>
          option(
            "reply",
            line.id,
            line.text,
            line.conditions,
            transcript.some(
              (entry) => entry.kind === "reply" && entry.lineId === line.id,
            ),
          ),
        );
      // Offered once a reply here has been tried, so a first question can
      // still insist on an answer.
      const canGoBack =
        replies.some((reply) => reply.chosenBefore) &&
        repliesAbove(conversation, position.lineId) !== null;
      const canLeave = leadsOtherwise(script, position.nodeId) !== null;
      return [
        ...replies,
        ...(canGoBack ? [option("back", "back", "", [], false)] : []),
        ...(canLeave ? [option("leave", "leave", "", [], false)] : []),
      ];
    }
    case "check":
      return ["PASS", "FAIL"].map((outcome) =>
        option("outcome", outcome, "", [], false),
      );
    case "decide":
      return ["TRUE", "FALSE"].map((answer) =>
        option("decision", answer, "", [], false),
      );
  }
}

/**
 * Chooses an option by its key and plays on to the next choice. Returns the
 * same state when the option isn't offered or is closed, so a second click on
 * a button that is already gone does nothing.
 */
export function choosePlayOption(
  script: PlayScript,
  state: PlayState,
  key: string,
): PlayState {
  const { position } = state;
  const options = playOptions(script, state);
  const index = options.findIndex((option) => option.key === key);
  const option = options[index];
  if (!option?.open || position.kind === "finished") return state;
  const run = new Run(script, state);
  if (position.kind === "starts") return run.enterNode(key, null);
  if (position.kind === "card") {
    const path = script.paths.get(position.nodeId)![index]!;
    if (option.kind === "choice") {
      run.record({
        kind: "choice",
        nodeId: position.nodeId,
        text: path.label,
      });
    }
    run.apply(path.outcomes);
    return run.enterNode(path.toNodeId, position.nodeId);
  }
  const { conversationId, nodeId } = position;
  const goOn = (followed: Followed) =>
    "state" in followed
      ? followed.state
      : run.enterNode(followed.toNodeId, nodeId);
  if (position.kind === "check") {
    const { lineId } = position;
    const outcome = key === "PASS" ? "PASS" : "FAIL";
    run.record({ kind: "check", lineId, outcome });
    return goOn(run.follow(conversationId, lineId, nodeId, outcome));
  }
  if (position.kind === "decide") {
    const { lineId, outcome, condition, decided } = position;
    const holds = key === "TRUE";
    run.record({ kind: "decision", text: factPhrase(condition), holds });
    return goOn(
      run.follow(conversationId, lineId, nodeId, outcome, [
        ...decided,
        { condition, holds },
      ]),
    );
  }
  if (option.kind === "back") {
    const conversation = script.conversations.get(conversationId)!;
    return run.stopAt({
      ...position,
      lineId: repliesAbove(conversation, position.lineId),
    });
  }
  if (option.kind === "leave") {
    return run.enterNode(leadsOtherwise(script, nodeId), nodeId);
  }
  const reply = script.conversations.get(conversationId)!.lines.get(key)!;
  run.say("reply", conversationId, reply);
  return goOn(run.follow(conversationId, reply.id, nodeId));
}

/** The state before the latest choice, or the same state at the start. */
export function goBack(state: PlayState): PlayState {
  return state.previous ?? state;
}
