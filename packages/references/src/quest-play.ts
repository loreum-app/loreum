/**
 * Plays a quest or a single conversation, one choice at a time. The person
 * picks replies, choices, and ways on; lines, cards, and endings between two
 * picks play by themselves.
 *
 * Every function is pure. A play-through is a PlayState, and each choice
 * returns a new one that keeps the state before it, so going back one step
 * returns to exactly what was true then. Starting again is startPlay.
 *
 * Conditions are short phrases. One that something in the world makes true is
 * tracked: an option that needs it is closed until it holds. Any other, such
 * as "Persuasion 14 or higher", is a note: it is shown, and the person
 * decides.
 *
 * The input types name only the fields used here, so the API's quests and
 * conversations can be passed as they are.
 */

export interface PlayLine {
  id: string;
  parentId: string | null;
  sortOrder: number;
  kind: "LINE" | "REPLY" | "ENDING" | "JUMP" | "CHECK" | "SECTION";
  text: string;
  onlyIf: readonly string[];
  makesTrue: readonly string[];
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
  makesTrue: readonly string[];
}

export interface PlayPath {
  id: string | null;
  fromNodeId: string;
  toNodeId: string | null;
  label: string;
  onlyIf: readonly string[];
  makesTrue: readonly string[];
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
   * Phrases that other quests and conversations of the world make true. They
   * are tracked, though nothing in this play-through makes them hold.
   */
  madeTrueElsewhere?: readonly string[];
};

interface IndexedConversation {
  lines: ReadonlyMap<string, PlayLine>;
  /** Children in order, by parent; the opening lines are under null. */
  children: ReadonlyMap<string | null, readonly PlayLine[]>;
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
  /** The keys of the phrases that something makes true. */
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
      /** The line's conditions that are notes. */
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
  /** A phrase that became true. */
  | { kind: "fact"; text: string };

/** Why a play-through stopped. */
export type PlayResult =
  | { kind: "quest-ending"; nodeId: string }
  /** A conversation played by itself reached an ending. */
  | { kind: "conversation-ending"; lineId: string }
  /** The quest doesn't say yet where this ending of a conversation leads. */
  | { kind: "unconnected-ending"; lineId: string; nodeId: string }
  /** Nothing follows this line, or this card when `lineId` is null. */
  | { kind: "nothing-follows"; lineId: string | null; nodeId: string | null }
  /** Only lines whose tracked conditions don't hold could come next. */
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
  | { kind: "finished"; result: PlayResult };

export interface PlayState {
  position: PlayPosition;
  /** The phrases that have become true, as first written. */
  facts: readonly string[];
  transcript: readonly PlayEntry[];
  /** The state before the latest choice; null at the start. */
  previous: PlayState | null;
}

export interface PlayCondition {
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

/** Phrases match when their keys are equal. */
export function phraseKey(phrase: string): string {
  return phrase.trim().toLowerCase();
}

export function samePhrase(a: string, b: string): boolean {
  return phraseKey(a) === phraseKey(b);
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

function indexConversation(
  conversation: PlayConversation,
): IndexedConversation {
  return {
    lines: new Map(conversation.lines.map((line) => [line.id, line])),
    children: groupBy(
      [...conversation.lines].sort(inOrder),
      (line) => line.parentId,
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
  const madeTrue = [
    ...conversations.flatMap((conversation) => conversation.lines),
    ...nodes,
    ...paths,
  ].flatMap((part) => part.makesTrue);
  return {
    conversationId: single ? source.conversation.id : null,
    conversations: new Map(
      conversations.map((c) => [c.id, indexConversation(c)]),
    ),
    nodes: new Map(nodes.map((node) => [node.id, node])),
    paths: groupBy([...paths].sort(inOrder), (path) => path.fromNodeId),
    startNodeIds: findStarts(nodes, paths),
    tracked: new Set(
      [...madeTrue, ...(source.madeTrueElsewhere ?? [])].map(phraseKey),
    ),
  };
}

/** The conditions that don't hold, in the order they are written. */
function unmetConditions(
  script: PlayScript,
  facts: readonly string[],
  onlyIf: readonly string[],
): PlayCondition[] {
  return onlyIf
    .filter((phrase) => !facts.some((fact) => samePhrase(fact, phrase)))
    .map((text) => ({ text, tracked: script.tracked.has(phraseKey(text)) }));
}

const trackedTexts = (conditions: readonly PlayCondition[]) =>
  conditions.filter((c) => c.tracked).map((c) => c.text);
const noteTexts = (conditions: readonly PlayCondition[]) =>
  conditions.filter((c) => !c.tracked).map((c) => c.text);

/** The nearest line above a line that offers replies. */
function repliesAbove(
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
  (conversation.children.get(lineId) ?? []).some((c) => c.kind === "REPLY");

/**
 * Where a conversation starts: null for the lines without a parent, or its
 * first section when there are none.
 */
function startOf(conversation: IndexedConversation): string | null {
  const top = conversation.children.get(null) ?? [];
  if (top.some((line) => line.kind !== "SECTION")) return null;
  return top[0]?.id ?? null;
}

/** Where a card leads when its conversation ends in no way it names. */
const leadsOtherwise = (script: PlayScript, nodeId: string | null) =>
  script.paths.get(nodeId ?? "")?.find((path) => path.endingLineId === null)
    ?.toNodeId ?? null;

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

/** Where following lines led: a state that waits or stopped, or a card. */
type Followed = { state: PlayState } | { toNodeId: string };

/**
 * One play-through moving on by itself until it needs a choice or stops. It
 * holds its own copies of the facts and transcript, so no earlier state
 * changes.
 */
class Run {
  private readonly facts: string[];
  private readonly transcript: PlayEntry[];
  /**
   * The lines and cards reached since the latest choice, each with how much
   * was true then. Facts only grow, so coming to one again with the same
   * number of them would repeat for ever.
   */
  private readonly reached = new Set<string>();

  constructor(
    private readonly script: PlayScript,
    private readonly from: PlayState | null,
  ) {
    this.facts = [...(from?.facts ?? [])];
    this.transcript = [...(from?.transcript ?? [])];
  }

  record(entry: PlayEntry): void {
    this.transcript.push(entry);
  }

  makeTrue(phrases: readonly string[]): void {
    for (const text of phrases) {
      if (this.facts.some((fact) => samePhrase(fact, text))) continue;
      this.facts.push(text);
      this.record({ kind: "fact", text });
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
      this.makeTrue(node.makesTrue);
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
    const paths = this.script.paths.get(node.id) ?? [];
    const leadsOn =
      node.kind === "CHOICE"
        ? paths.length > 0
        : paths[0] !== undefined && paths[0].toNodeId !== null;
    return leadsOn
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
   * it went. In a quest, an ending that leads to a card returns that card.
   */
  follow(
    conversationId: string,
    afterId: string | null,
    nodeId: string | null,
    outcome: "PASS" | "FAIL" | null = null,
  ): Followed {
    const conversation = this.script.conversations.get(conversationId) ?? {
      lines: new Map<string, PlayLine>(),
      children: new Map<string | null, PlayLine[]>(),
    };
    let parentId = afterId ?? startOf(conversation);
    for (;;) {
      const children = (conversation.children.get(parentId) ?? []).filter(
        (child) =>
          child.kind !== "SECTION" &&
          (child.outcome === null || child.outcome === outcome),
      );
      if (children.some((child) => child.kind === "REPLY")) {
        return {
          state: this.stopAt({
            kind: "replies",
            nodeId,
            conversationId,
            lineId: parentId,
          }),
        };
      }
      const next = children.find((line) => this.missing([line]).length === 0);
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
          : { state: this.finish(this.whyNone(children, parentId, nodeId)) };
      }
      if (next.kind === "CHECK") {
        this.makeTrue(next.makesTrue);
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
        this.makeTrue(next.makesTrue);
        const target = conversation.lines.get(next.goesToId ?? "");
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
      if (position.kind !== "replies" && position.kind !== "check") return null;
      if (position.nodeId !== nodeId) return null;
      if (position.kind === "replies") return position.lineId;
    }
    return null;
  }

  /** Records a line or a reply, and makes its phrases true. */
  say(kind: "line" | "reply", conversationId: string, line: PlayLine): void {
    this.record({
      kind,
      conversationId,
      lineId: line.id,
      text: line.text,
      notes: noteTexts(unmetConditions(this.script, this.facts, line.onlyIf)),
    });
    this.makeTrue(line.makesTrue);
  }

  /** The tracked conditions of the lines that don't hold, each once. */
  private missing(lines: readonly PlayLine[]): string[] {
    const missing = lines.flatMap((line) =>
      trackedTexts(unmetConditions(this.script, this.facts, line.onlyIf)),
    );
    return missing.filter(
      (text, i) => missing.findIndex((m) => samePhrase(m, text)) === i,
    );
  }

  private whyNone(
    children: readonly PlayLine[],
    parentId: string | null,
    nodeId: string | null,
  ): PlayResult {
    if (children.length > 0) {
      return { kind: "closed", missing: this.missing(children) };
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
    this.makeTrue(ending.makesTrue);
    if (nodeId === null) {
      return {
        state: this.finish({ kind: "conversation-ending", lineId: ending.id }),
      };
    }
    const toNodeId = this.script.paths
      .get(nodeId)
      ?.find((path) => path.endingLineId === ending.id)?.toNodeId;
    const next = toNodeId ?? leadsOtherwise(this.script, nodeId);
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
    const key = `${this.facts.length}:${place}`;
    if (this.reached.has(key)) return true;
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
    onlyIf: readonly string[],
    chosenBefore: boolean,
  ): PlayOption => {
    const unmet = unmetConditions(script, state.facts, onlyIf);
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
            option("continue", path.id ?? "0", "", path.onlyIf, false),
          );
      }
      return paths.map((path, index) =>
        option(
          "choice",
          path.id ?? String(index),
          path.label,
          path.onlyIf,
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
            line.onlyIf,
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
    run.makeTrue(path.makesTrue);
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
