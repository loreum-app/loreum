/**
 * Looks for problems in a world's quests and conversations: places nobody can
 * reach, conditions that can never hold, dead ends, and loops.
 *
 * What can follow a line or a card is decided by the functions of
 * quest-play.ts that Try it uses. This module works out everything that could
 * ever happen by them, and leans towards "possible" so that a problem it is
 * certain of is real:
 *
 * - Every quest can be started and every conversation opened, in any order.
 * - A fact could have its starting value, or any value that something
 *   reachable sets. Once something reachable adds to a number, it could be
 *   anything from its lowest value up, and the same downwards.
 * - A condition on a fact that nothing changes could always hold, because it
 *   is decided outside the story.
 */

import {
  indexConversation,
  jumpLandsAt,
  leadsAfterEnding,
  leadsOtherwise,
  offeredPaths,
  playScript,
  repliesAbove,
  startOf,
  whatFollows,
  type IndexedConversation,
  type PlayConversation,
  type PlayLine,
  type PlayNode,
  type PlayPath,
  type PlayScript,
} from "./quest-play";
import {
  conditionHolds,
  FACT_LIMITS,
  factPhrase,
  type FactCondition,
  type FactOutcome,
  type FactRef,
  type FactValue,
} from "./story-facts";

export interface CheckedQuest {
  id: string;
  name: string;
  nodes: readonly PlayNode[];
  paths: readonly PlayPath[];
}

export interface CheckedConversation extends PlayConversation {
  name: string;
}

export interface CheckedStory {
  quests: readonly CheckedQuest[];
  conversations: readonly CheckedConversation[];
  /** Whether these are all of the world's quests and conversations. */
  complete: boolean;
}

export const STORY_CHECK_LIMITS = {
  /** Cards, paths, and lines read for one check. */
  parts: 60_000,
  /** Places looked at in one check, counting each time. */
  steps: 2_000_000,
  findings: 500,
} as const;

export type StoryFindingKind =
  /** Nothing leads to a card or line. */
  | "unreachable"
  /** A condition can never hold. */
  | "never-true"
  /** Play stops at something that isn't an ending. */
  | "dead-end"
  /** Play stops when no condition holds. */
  | "stuck"
  /** Play goes round without a way to an ending. */
  | "loop"
  /** Conditions check a fact that nothing changes. */
  | "never-changed"
  /** Something changes a fact that no condition checks. */
  | "never-checked";

/** Where to fix a problem. */
export type StoryPlace =
  | { kind: "card"; questId: string; nodeId: string }
  | { kind: "path"; questId: string; nodeId: string; pathId: string }
  /** The whole conversation when `lineId` is null. */
  | { kind: "line"; conversationId: string; lineId: string | null }
  | { kind: "fact"; factId: string; name: string };

export interface StoryFinding {
  kind: StoryFindingKind;
  /** False for something that is a problem only in some stories or games. */
  certain: boolean;
  /** The problem in a sentence or two. */
  message: string;
  place: StoryPlace;
}

export interface StoryCheck {
  findings: StoryFinding[];
  /**
   * Why the list may lack problems, or null when the whole story was checked:
   * "story" when the check stopped before it had seen everything, "findings"
   * when there are more than the list holds.
   */
  cutShort: "story" | "findings" | null;
}

// ── Values a fact could have ──────────────────────────────────────────────

interface PossibleValues {
  /** The starting value and every value set. */
  set: Set<FactValue>;
  /** Something adds, so any number above the lowest is possible. */
  up: boolean;
  /** Something subtracts, so any number below the highest is possible. */
  down: boolean;
}

/** The smallest difference between two numbers a fact can hold. */
const SMALLEST_STEP = 10 ** -FACT_LIMITS.decimals;

/**
 * Values that stand for all possible ones: whatever the conditions say of
 * every other possible value, they say of one of these.
 */
function telling(
  values: PossibleValues,
  conditions: readonly FactCondition[],
): FactValue[] {
  if (!values.up && !values.down) return [...values.set];
  const numbers = [...values.set].map(Number);
  const lowest = values.down ? -Infinity : Math.min(...numbers);
  const highest = values.up ? Infinity : Math.max(...numbers);
  const around = conditions.flatMap(({ value }) => [
    Number(value) - SMALLEST_STEP,
    Number(value),
    Number(value) + SMALLEST_STEP,
  ]);
  return [
    ...numbers,
    ...around.filter((value) => value >= lowest && value <= highest),
  ];
}

const quoted = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  const short = line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
  return `"${short.replaceAll('"', "'")}"`;
};

const wordsOf = (conditions: readonly FactCondition[]) =>
  conditions.map((condition) => quoted(factPhrase(condition))).join(" and ");

/** Most combinations of values to try before a problem is left out. */
const MOST_COMBINATIONS = 1024;

class Facts {
  private readonly possible = new Map<string, PossibleValues>();
  /**
   * The only value outcomes ever give a fact. Once it has that value, it
   * keeps it.
   */
  private readonly lasting = new Map<string, FactValue | null>();

  constructor(outcomes: Iterable<FactOutcome>) {
    for (const { fact, operator, value } of outcomes) {
      if (!this.possible.has(fact.id)) {
        this.possible.set(fact.id, {
          set: new Set([fact.startValue]),
          up: false,
          down: false,
        });
      }
      const only = this.lasting.get(fact.id);
      this.lasting.set(
        fact.id,
        operator === "SET" && (only === undefined || only === value)
          ? value
          : null,
      );
    }
  }

  /** Allows for an outcome; true when it makes a new value possible. */
  allow({ fact, operator, value }: FactOutcome): boolean {
    const values = this.possible.get(fact.id)!;
    if (operator === "SET") {
      const before = values.set.size;
      values.set.add(value);
      return values.set.size > before;
    }
    const step = operator === "ADD" ? Number(value) : -Number(value);
    if (step === 0 || values[step > 0 ? "up" : "down"]) return false;
    values[step > 0 ? "up" : "down"] = true;
    return true;
  }

  /** The conditions on facts the story changes, by fact. */
  private changing(
    conditions: readonly FactCondition[],
  ): Map<string, FactCondition[]> {
    const byFact = new Map<string, FactCondition[]>();
    for (const condition of conditions) {
      const { id } = condition.fact;
      if (!this.possible.has(id)) continue;
      const others = byFact.get(id);
      if (others) others.push(condition);
      else byFact.set(id, [condition]);
    }
    return byFact;
  }

  /** The conditions that can't hold together, or null when all could. */
  impossible(conditions: readonly FactCondition[]): FactCondition[] | null {
    for (const [id, onFact] of this.changing(conditions)) {
      const values = telling(this.possible.get(id)!, onFact);
      const alone = onFact.find(
        (condition) =>
          !values.some((value) => conditionHolds(value, condition)),
      );
      if (alone) return [alone];
      if (
        !values.some((value) =>
          onFact.every((condition) => conditionHolds(value, condition)),
        )
      ) {
        return onFact;
      }
    }
    return null;
  }

  /** Whether the conditions hold whatever happened before. */
  always(conditions: readonly FactCondition[]): boolean {
    return [...this.changing(conditions)].every(([id, onFact]) =>
      telling(this.possible.get(id)!, onFact).every((value) =>
        onFact.every((condition) => conditionHolds(value, condition)),
      ),
    );
  }

  /**
   * Whether one of the alternatives holds whatever happened before; null when
   * there are too many combinations to say. `known` holds facts whose value
   * is certain here.
   */
  oneHolds(
    alternatives: readonly (readonly FactCondition[])[],
    known: ReadonlyMap<string, FactValue>,
  ): boolean | null {
    const byFact = this.changing(alternatives.flat());
    const choices = [...byFact].map(([id, onFact]) => {
      const value = known.get(id);
      return {
        id,
        values:
          value === undefined
            ? telling(this.possible.get(id)!, onFact)
            : [value],
      };
    });
    const count = choices.reduce((n, { values }) => n * values.length, 1);
    if (count > MOST_COMBINATIONS) return null;
    for (let nth = 0; nth < count; nth++) {
      const now = new Map<string, FactValue>();
      let rest = nth;
      for (const { id, values } of choices) {
        now.set(id, values[rest % values.length]!);
        rest = Math.floor(rest / values.length);
      }
      const holds = (condition: FactCondition) => {
        const value = now.get(condition.fact.id);
        return value === undefined || conditionHolds(value, condition);
      };
      if (!alternatives.some((conditions) => conditions.every(holds))) {
        return false;
      }
    }
    return true;
  }

  /** The value a fact keeps once it has it, if there is one. */
  lastingValue(fact: FactRef): FactValue | null {
    return this.lasting.get(fact.id) ?? null;
  }
}

// ── What could happen in a conversation ───────────────────────────────────

class OutOfSteps extends Error {}

/** Counts the places looked at, and stops a check that looks at too many. */
class Budget {
  constructor(private steps: number) {}

  spend(): void {
    if (this.steps-- <= 0) throw new OutOfSteps();
  }
}

/** A point at which play stops and nothing in the conversation follows. */
interface RunOut {
  /** Null when the conversation has no lines. */
  lineId: string | null;
  outcome: "PASS" | "FAIL" | null;
}

/** Everything that could happen in a conversation. */
interface ConversationWalk {
  /** The lines that could be said, chosen, or passed through. */
  reached: Set<string>;
  endings: Set<string>;
  /** Where nothing follows and there are no replies to go back to. */
  runsOut: Map<string, RunOut>;
  /** Lines, or null for the start, after which every way on could be shut. */
  shut: Map<string | null, "lines" | "replies">;
  offersReplies: boolean;
  /**
   * The states of play and where each leads, for finding loops. `stops` says
   * whether play could stop or leave the conversation there.
   */
  moves: Map<string, Move>;
}

interface Move {
  lineId: string | null;
  offersReplies: boolean;
  to: string[];
  stops: boolean;
}

/** A point in a conversation, just after a line or at its replies. */
interface Point {
  at: "after" | "replies";
  lineId: string | null;
  outcome: "PASS" | "FAIL" | null;
  /** The line whose replies the person last chose from; null for none. */
  chosenFrom: string | null;
}

const pointKey = ({ at, lineId, outcome, chosenFrom }: Point) =>
  JSON.stringify([at, lineId, outcome, chosenFrom]);

const outcomeIn = (runOut: RunOut) =>
  JSON.stringify([runOut.lineId, runOut.outcome]);

/**
 * The facts whose value is certain after a line: those with a lasting value
 * that the lines on the way down to it set or needed.
 */
function knownAfter(
  conversation: IndexedConversation,
  jumpTargets: ReadonlySet<string>,
  facts: Facts,
  lineId: string | null,
): Map<string, FactValue> {
  const known = new Map<string, FactValue>();
  const note = ({ fact, value }: FactCondition | FactOutcome) => {
    if (facts.lastingValue(fact) === value) known.set(fact.id, value);
  };
  let line = conversation.lines.get(lineId ?? "");
  while (line) {
    line.outcomes.forEach(note);
    // A jump says a line without looking at its conditions or what is above.
    if (jumpTargets.has(line.id)) break;
    line.conditions
      .filter((condition) => condition.operator === "EQUALS")
      .forEach(note);
    line = conversation.lines.get(line.parentId ?? "");
  }
  return known;
}

function walkConversation(
  conversation: IndexedConversation,
  jumpTargets: ReadonlySet<string>,
  facts: Facts,
  budget: Budget,
): ConversationWalk {
  const walk: ConversationWalk = {
    reached: new Set(),
    endings: new Set(),
    runsOut: new Map(),
    shut: new Map(),
    offersReplies: false,
    moves: new Map(),
  };
  const start: Point = {
    at: "after",
    lineId: startOf(conversation),
    outcome: null,
    chosenFrom: null,
  };
  if (start.lineId !== null) walk.reached.add(start.lineId);
  const waiting = [start];
  const seen = new Set([pointKey(start)]);

  /** Whether the ways on could all be shut, which is noted for the report. */
  const couldBeShut = (point: Point, ways: readonly PlayLine[]) => {
    if (ways.some((line) => facts.always(line.conditions))) return false;
    if (ways.every((line) => facts.impossible(line.conditions))) return true;
    const known = knownAfter(conversation, jumpTargets, facts, point.lineId);
    const oneHolds = facts.oneHolds(
      ways.map((line) => line.conditions),
      known,
    );
    if (oneHolds === false) {
      walk.shut.set(point.lineId, point.at === "after" ? "lines" : "replies");
    }
    return oneHolds !== true;
  };

  for (let point = waiting.pop(); point; point = waiting.pop()) {
    const { lineId, outcome, chosenFrom } = point;
    const move: Move = {
      lineId,
      offersReplies: point.at === "replies",
      to: [],
      stops: false,
    };
    walk.moves.set(pointKey(point), move);
    const goTo = (next: Point) => {
      budget.spend();
      const key = pointKey(next);
      move.to.push(key);
      if (seen.has(key)) return;
      seen.add(key);
      waiting.push(next);
    };
    const after = (id: string, passed: "PASS" | "FAIL" | null = null) =>
      goTo({ at: "after", lineId: id, outcome: passed, chosenFrom });
    const offer = (id: string | null) =>
      goTo({ at: "replies", lineId: id, outcome: null, chosenFrom: null });

    const following = whatFollows(conversation, lineId, outcome);
    if (point.at === "replies") {
      const replies = following.kind === "replies" ? following.replies : [];
      walk.offersReplies = true;
      let canChoose = false;
      for (const reply of replies) {
        budget.spend();
        if (facts.impossible(reply.conditions)) continue;
        canChoose = true;
        walk.reached.add(reply.id);
        goTo({
          at: "after",
          lineId: reply.id,
          outcome: null,
          chosenFrom: lineId,
        });
      }
      const above = repliesAbove(conversation, lineId);
      if (canChoose && above !== null) offer(above);
      move.stops = couldBeShut(point, replies);
      continue;
    }
    if (following.kind === "replies") {
      offer(lineId);
      continue;
    }
    if (following.kind === "nothing") {
      const returns =
        chosenFrom !== null &&
        conversation.lines.get(lineId ?? "")?.kind === "LINE";
      if (returns) {
        offer(chosenFrom);
        continue;
      }
      move.stops = true;
      const runOut = { lineId, outcome };
      walk.runsOut.set(outcomeIn(runOut), runOut);
      continue;
    }
    move.stops = couldBeShut(point, following.lines);
    for (const line of following.lines) {
      budget.spend();
      if (facts.impossible(line.conditions)) continue;
      walk.reached.add(line.id);
      if (line.kind === "ENDING") {
        walk.endings.add(line.id);
        move.stops = true;
      } else if (line.kind === "CHECK") {
        after(line.id, "PASS");
        after(line.id, "FAIL");
      } else if (line.kind === "JUMP") {
        const target = jumpLandsAt(conversation, line);
        if (target) {
          walk.reached.add(target.id);
          after(target.id);
        } else {
          const runOut = { lineId: line.id, outcome: null };
          walk.runsOut.set(outcomeIn(runOut), runOut);
          move.stops = true;
        }
      } else {
        after(line.id);
      }
      // The first line whose conditions hold is said, so none after this is.
      if (facts.always(line.conditions)) break;
    }
  }
  return walk;
}

/**
 * The items from which none that `stops` can be reached, in the given order.
 * `to` gives where each leads.
 */
function trapped<K>(
  items: ReadonlyMap<K, { to: readonly K[]; stops: boolean }>,
): K[] {
  const from = new Map<K, K[]>();
  const free = new Set<K>();
  const waiting: K[] = [];
  for (const [key, { to, stops }] of items) {
    for (const next of to) {
      const before = from.get(next);
      if (before) before.push(key);
      else from.set(next, [key]);
    }
    if (stops) {
      free.add(key);
      waiting.push(key);
    }
  }
  for (let key = waiting.pop(); key !== undefined; key = waiting.pop()) {
    for (const before of from.get(key) ?? []) {
      if (free.has(before)) continue;
      free.add(before);
      waiting.push(before);
    }
  }
  return [...items.keys()].filter((key) => !free.has(key));
}

/**
 * One item of each group of loops that play can't get out of, as `trapped`
 * finds them. Loops that lead into each other are one group.
 */
function loops<K>(
  items: ReadonlyMap<K, { to: readonly K[]; stops: boolean }>,
): K[] {
  const found: K[] = [];
  const reported = new Set<K>();
  for (const key of trapped(items)) {
    if (reported.has(key)) continue;
    // Everything this leads to is trapped too, and following it long enough
    // comes round to an item that is in a loop.
    const way = new Set<K>();
    let next = key;
    while (!way.has(next)) {
      way.add(next);
      next = items.get(next)!.to[0]!;
    }
    let known = false;
    const waiting = [key];
    const group = new Set([key]);
    for (let at = waiting.pop(); at !== undefined; at = waiting.pop()) {
      if (reported.has(at)) known = true;
      for (const to of items.get(at)!.to) {
        if (group.has(to) || reported.has(to)) {
          known ||= reported.has(to);
          continue;
        }
        group.add(to);
        waiting.push(to);
      }
    }
    group.forEach((item) => reported.add(item));
    if (!known) found.push(next);
  }
  return found;
}

// ── What could happen in a quest ──────────────────────────────────────────

interface QuestWalk {
  reached: Set<string>;
  moves: Map<string, { to: string[]; stops: boolean }>;
}

const targetsIn = (script: PlayScript, id: string | null) =>
  id !== null && script.nodes.has(id) ? [id] : [];

/** Where a card could lead, and whether play could stop at it. */
function waysOn(
  script: PlayScript,
  node: PlayNode,
  facts: Facts,
  walkOf: (conversationId: string | undefined) => ConversationWalk,
): { to: string[]; stops: boolean } {
  if (node.kind === "ENDING") return { to: [], stops: true };
  if (node.kind !== "CONVERSATION") {
    const paths = offeredPaths(script, node);
    const open = paths.filter((path) => !facts.impossible(path.conditions));
    return {
      to: open.flatMap((path) => targetsIn(script, path.toNodeId)),
      stops:
        open.some((path) => path.toNodeId === null) ||
        facts.oneHolds(
          paths.map((path) => path.conditions),
          new Map(),
        ) !== true,
    };
  }
  const walk = walkOf(node.conversation?.id);
  const otherwise = leadsOtherwise(script, node.id);
  const leads = [...walk.endings].map((id) =>
    leadsAfterEnding(script, node.id, id),
  );
  if (walk.runsOut.size > 0) leads.push(otherwise);
  // From its replies the person can leave, if the card leads on otherwise.
  if (walk.offersReplies && otherwise !== null) leads.push(otherwise);
  return {
    to: [...new Set(leads)].flatMap((id) => targetsIn(script, id)),
    stops:
      leads.includes(null) ||
      walk.shut.size > 0 ||
      // Play that never leaves the conversation is reported there.
      leads.length === 0,
  };
}

function walkQuest(
  script: PlayScript,
  facts: Facts,
  walkOf: (conversationId: string | undefined) => ConversationWalk,
  budget: Budget,
): QuestWalk {
  const walk: QuestWalk = { reached: new Set(), moves: new Map() };
  const waiting = [...script.startNodeIds];
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (walk.reached.has(id)) continue;
    walk.reached.add(id);
    const ways = waysOn(script, script.nodes.get(id)!, facts, walkOf);
    walk.moves.set(id, ways);
    for (const to of ways.to) {
      budget.spend();
      waiting.push(to);
    }
  }
  return walk;
}

// ── The check ─────────────────────────────────────────────────────────────

interface ConversationInCheck {
  source: CheckedConversation;
  index: IndexedConversation;
  jumpTargets: ReadonlySet<string>;
}

interface QuestInCheck {
  source: CheckedQuest;
  script: PlayScript;
}

const EMPTY_CONVERSATION: ConversationWalk = {
  reached: new Set(),
  endings: new Set(),
  runsOut: new Map([["", { lineId: null, outcome: null }]]),
  shut: new Map(),
  offersReplies: false,
  moves: new Map(),
};

const conditionsIn = (source: CheckedStory): FactCondition[] => [
  ...source.conversations.flatMap((c) => c.lines.flatMap((l) => l.conditions)),
  ...source.quests.flatMap((q) => q.paths.flatMap((p) => p.conditions)),
];
const outcomesIn = (source: CheckedStory): FactOutcome[] => [
  ...source.conversations.flatMap((c) => c.lines.flatMap((l) => l.outcomes)),
  ...source.quests.flatMap((q) =>
    [...q.nodes, ...q.paths].flatMap((part) => part.outcomes),
  ),
];

/** Works out everything that could happen, a quest or conversation at a time. */
class StoryWalk {
  readonly facts: Facts;
  readonly conversations: ReadonlyMap<string, ConversationInCheck>;
  readonly quests: readonly QuestInCheck[];
  readonly conversationWalks = new Map<string, ConversationWalk>();
  readonly questWalks = new Map<string, QuestWalk>();

  constructor(
    story: CheckedStory,
    private readonly budget: Budget,
  ) {
    this.facts = new Facts(outcomesIn(story));
    this.conversations = new Map(
      story.conversations.map((source) => [
        source.id,
        {
          source,
          index: indexConversation(source),
          jumpTargets: new Set(
            source.lines.flatMap((line) =>
              line.goesToId === null ? [] : [line.goesToId],
            ),
          ),
        },
      ]),
    );
    this.quests = story.quests.map((source) => ({
      source,
      script: playScript({ quest: source, conversations: [] }),
    }));
  }

  readonly walkOf = (conversationId: string | undefined) =>
    this.conversationWalks.get(conversationId ?? "") ?? EMPTY_CONVERSATION;

  /**
   * Walks everything again whenever a fact it checks could have a new value,
   * until nothing new is possible.
   */
  *run(): Generator<void, void> {
    const checkedBy = new Map<string, Set<string>>();
    const usedBy = new Map<string, Set<string>>();
    const link = (map: Map<string, Set<string>>, from: string, to: string) => {
      const linked = map.get(from);
      if (linked) linked.add(to);
      else map.set(from, new Set([to]));
    };
    for (const [id, { source }] of this.conversations) {
      for (const line of source.lines) {
        for (const { fact } of line.conditions) link(checkedBy, fact.id, id);
      }
    }
    const quests = new Map(this.quests.map((q) => [q.source.id, q]));
    for (const [id, { source }] of quests) {
      for (const path of source.paths) {
        for (const { fact } of path.conditions) link(checkedBy, fact.id, id);
      }
      for (const { conversation } of source.nodes) {
        if (conversation) link(usedBy, conversation.id, id);
      }
    }

    const due = new Set([...this.conversations.keys(), ...quests.keys()]);
    const allow = (outcomes: readonly FactOutcome[]) => {
      for (const outcome of outcomes) {
        if (!this.facts.allow(outcome)) continue;
        checkedBy.get(outcome.fact.id)?.forEach((id) => due.add(id));
      }
    };
    // A set gives its items in the order they were added, also those added
    // during the loop, so everything waits its turn.
    for (const id of due) {
      due.delete(id);
      const conversation = this.conversations.get(id);
      if (conversation) {
        const walk = walkConversation(
          conversation.index,
          conversation.jumpTargets,
          this.facts,
          this.budget,
        );
        this.conversationWalks.set(id, walk);
        usedBy.get(id)?.forEach((questId) => due.add(questId));
        for (const lineId of walk.reached) {
          allow(conversation.index.lines.get(lineId)!.outcomes);
        }
      } else {
        const { script } = quests.get(id)!;
        const walk = walkQuest(script, this.facts, this.walkOf, this.budget);
        this.questWalks.set(id, walk);
        for (const nodeId of walk.reached) {
          const node = script.nodes.get(nodeId)!;
          allow(node.outcomes);
          if (node.kind === "CONVERSATION") continue;
          for (const path of offeredPaths(script, node)) {
            if (!this.facts.impossible(path.conditions)) allow(path.outcomes);
          }
        }
      }
      yield;
    }
  }
}

const LINE_NAME: Record<PlayLine["kind"], string> = {
  LINE: "line",
  REPLY: "reply",
  ENDING: "ending",
  JUMP: "jump",
  CHECK: "skill check",
  SECTION: "section",
};
const CARD_NAME: Record<PlayNode["kind"], string> = {
  STEP: "step",
  CHOICE: "choice",
  CONVERSATION: "conversation",
  ENDING: "ending",
};

const lineName = (line: PlayLine) =>
  line.text.trim()
    ? `the ${LINE_NAME[line.kind]} ${quoted(line.text)}`
    : `this ${LINE_NAME[line.kind]}`;

/**
 * Checks a story. It gives way after each quest and conversation, so that a
 * server can answer other requests in between.
 */
export function* checkStory(
  story: CheckedStory,
  limits: { steps: number; findings: number } = STORY_CHECK_LIMITS,
): Generator<void, StoryCheck> {
  const walk = new StoryWalk(story, new Budget(limits.steps));
  let complete = story.complete;
  try {
    yield* walk.run();
  } catch (error) {
    if (!(error instanceof OutOfSteps)) throw error;
    complete = false;
  }

  const findings: StoryFinding[] = [];
  for (const quest of walk.quests) {
    findings.push(...questFindings(quest, walk, complete));
    yield;
  }
  const cards = conversationCards(walk);
  for (const conversation of walk.conversations.values()) {
    findings.push(
      ...conversationFindings(
        conversation,
        walk,
        cards.get(conversation.source.id) ?? null,
        complete,
      ),
    );
    yield;
  }
  if (complete) findings.push(...factFindings(story));

  const certainFirst = [
    ...findings.filter((finding) => finding.certain),
    ...findings.filter((finding) => !finding.certain),
  ];
  return {
    findings: certainFirst.slice(0, limits.findings),
    cutShort: !complete
      ? "story"
      : findings.length > limits.findings
        ? "findings"
        : null,
  };
}

// ── Findings ──────────────────────────────────────────────────────────────

const neverTrue = (
  conditions: readonly FactCondition[],
  what: string,
  place: StoryPlace,
): StoryFinding => ({
  kind: "never-true",
  certain: true,
  message:
    conditions.length === 1
      ? `${what} needs ${wordsOf(conditions)}, and nothing in the story makes that true.`
      : `${what} needs ${wordsOf(conditions)}, which can't hold together.`,
  place,
});

function questFindings(
  { source, script }: QuestInCheck,
  { facts, walkOf, questWalks, conversations }: StoryWalk,
  complete: boolean,
): StoryFinding[] {
  const walk = questWalks.get(source.id);
  if (!walk) return [];
  const cardName = (node: PlayNode) => {
    const title =
      node.kind === "CONVERSATION"
        ? conversations.get(node.conversation?.id ?? "")?.source.name
        : node.title;
    return title?.trim()
      ? `the ${CARD_NAME[node.kind]} ${quoted(title)}`
      : `this ${CARD_NAME[node.kind]}`;
  };
  const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
  const onCard = (node: PlayNode): StoryPlace => ({
    kind: "card",
    questId: source.id,
    nodeId: node.id,
  });
  const onPath = (node: PlayNode, path: PlayPath): StoryPlace =>
    path.id === null
      ? onCard(node)
      : { kind: "path", questId: source.id, nodeId: node.id, pathId: path.id };

  const findings: StoryFinding[] = [];
  const deadEnd = (message: string, place: StoryPlace) =>
    findings.push({ kind: "dead-end", certain: true, message, place });
  /** Cards that another finding explains why nobody reaches. */
  const explained = new Set<string>();

  for (const node of [...script.nodes.values()].sort(
    (a, b) => a.x - b.x || a.y - b.y,
  )) {
    if (!walk.reached.has(node.id)) continue;
    const paths = script.paths.get(node.id) ?? [];
    if (node.kind === "STEP" && offeredPaths(script, node).length === 0) {
      deadEnd(
        `Nothing follows ${cardName(node)}, and it isn't an ending.`,
        onCard(node),
      );
    }
    if (node.kind === "CHOICE") {
      if (paths.length === 0) {
        deadEnd(`${capital(cardName(node))} has no options.`, onCard(node));
      }
      let someImpossible = false;
      for (const path of paths) {
        const impossible = facts.impossible(path.conditions);
        if (impossible) {
          someImpossible = true;
          if (path.toNodeId !== null) explained.add(path.toNodeId);
          if (complete) {
            findings.push(
              neverTrue(
                impossible,
                `The option ${quoted(path.label)}`,
                onPath(node, path),
              ),
            );
          }
        } else if (path.toNodeId === null) {
          deadEnd(
            `The option ${quoted(path.label)} leads nowhere.`,
            onPath(node, path),
          );
        }
      }
      const allImpossible =
        someImpossible && paths.every((p) => facts.impossible(p.conditions));
      if (
        !allImpossible &&
        paths.length > 0 &&
        facts.oneHolds(
          paths.map((path) => path.conditions),
          new Map(),
        ) === false
      ) {
        findings.push({
          kind: "stuck",
          certain: false,
          message: `Every option of ${cardName(node)} has a condition, so the player may find none of them open.`,
          place: onCard(node),
        });
      }
    }
    if (node.kind === "CONVERSATION") {
      const conversation = conversations.get(node.conversation?.id ?? "");
      if (!conversation) {
        // Its conversation wasn't read, so nothing is known about it.
        if (node.conversation && !complete) continue;
        deadEnd("This card has no conversation yet.", onCard(node));
        continue;
      }
      const talk = walkOf(conversation.source.id);
      for (const endingId of talk.endings) {
        if (leadsAfterEnding(script, node.id, endingId) !== null) continue;
        const ending = conversation.index.lines.get(endingId)!;
        deadEnd(
          `The quest doesn't say what follows when ${cardName(node)} ends with ${quoted(ending.text)}.`,
          onCard(node),
        );
      }
      for (const path of paths) {
        const { endingLineId, toNodeId } = path;
        if (endingLineId === null || toNodeId === null) continue;
        if (!talk.endings.has(endingLineId)) explained.add(toNodeId);
      }
    }
  }
  if (!complete) return findings;

  for (const id of loops(walk.moves)) {
    const node = script.nodes.get(id)!;
    findings.push({
      kind: "loop",
      certain: true,
      message: `From ${cardName(node)}, the quest goes round for ever and never reaches an ending.`,
      place: onCard(node),
    });
  }
  findings.push(
    ...unreachedCards(script, walk, explained).map((node): StoryFinding => ({
      kind: "unreachable",
      certain: true,
      message: `Nothing leads to ${cardName(node)}, so the player never gets there.`,
      place: onCard(node),
    })),
  );
  return findings;
}

/**
 * The unreached cards to report, from left to right: not those that follow
 * another unreached card, nor those that another finding explains.
 */
function unreachedCards(
  script: PlayScript,
  walk: QuestWalk,
  explained: ReadonlySet<string>,
): PlayNode[] {
  const accounted = new Set(walk.reached);
  const account = (nodeId: string) => {
    const waiting = [nodeId];
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      if (accounted.has(id)) continue;
      accounted.add(id);
      for (const path of script.paths.get(id) ?? []) {
        waiting.push(...targetsIn(script, path.toNodeId));
      }
    }
  };
  explained.forEach(account);
  const missing = [...script.nodes.values()]
    .filter((node) => !accounted.has(node.id))
    .sort((a, b) => a.x - b.x || a.y - b.y);
  const ledTo = new Set(
    missing.flatMap((node) =>
      (script.paths.get(node.id) ?? []).map((path) => path.toNodeId),
    ),
  );
  const found: PlayNode[] = [];
  // First the cards no other missing card leads to, then one of each circle.
  for (const node of [
    ...missing.filter((node) => !ledTo.has(node.id)),
    ...missing,
  ]) {
    if (accounted.has(node.id)) continue;
    found.push(node);
    account(node.id);
  }
  return found;
}

/** A card that opens a conversation and can be reached. */
interface ConversationCard {
  questName: string;
  /** Whether the card says where to go when the conversation just stops. */
  leadsOtherwise: boolean;
}

/** The reachable cards of every conversation that some card uses. */
function conversationCards(walk: StoryWalk): Map<string, ConversationCard[]> {
  const cards = new Map<string, ConversationCard[]>();
  for (const { source, script } of walk.quests) {
    const reached = walk.questWalks.get(source.id)?.reached;
    for (const node of source.nodes) {
      if (!node.conversation) continue;
      const { id } = node.conversation;
      if (!cards.has(id)) cards.set(id, []);
      if (!reached?.has(node.id)) continue;
      cards.get(id)!.push({
        questName: source.name,
        leadsOtherwise: leadsOtherwise(script, node.id) !== null,
      });
    }
  }
  return cards;
}

/** `cards` is null for a conversation that no quest uses. */
function conversationFindings(
  { source, index }: ConversationInCheck,
  { facts, conversationWalks }: StoryWalk,
  cards: readonly ConversationCard[] | null,
  complete: boolean,
): StoryFinding[] {
  const walk = conversationWalks.get(source.id);
  if (!walk || source.lines.length === 0) return emptyFinding(source, cards);
  const at = (lineId: string | null): StoryPlace => ({
    kind: "line",
    conversationId: source.id,
    lineId,
  });
  const findings: StoryFinding[] = [];

  if (complete) findings.push(...unreachedLines(index, walk, facts, at));

  // A card that leads on otherwise takes over when the conversation stops.
  const stopsIn = cards?.find((card) => !card.leadsOtherwise) ?? null;
  const canStop = cards === null || stopsIn !== null;
  if (canStop) {
    for (const { lineId, outcome } of walk.runsOut.values()) {
      const line = index.lines.get(lineId ?? "");
      if (!line) continue;
      const where =
        outcome === null
          ? `Nothing follows ${lineName(line)}`
          : `Nothing follows when ${lineName(line)} ${outcome === "PASS" ? "passes" : "fails"}`;
      findings.push({
        kind: "dead-end",
        certain: stopsIn !== null,
        message: stopsIn
          ? `${where}, and the quest ${quoted(stopsIn.questName)} doesn't say where to go from there.`
          : `${where}, and it isn't an ending.`,
        place: at(lineId),
      });
    }
  }
  for (const [lineId, kind] of walk.shut) {
    // The person can always leave when the card leads on otherwise.
    if (kind === "replies" && !canStop) continue;
    const ways = waysAfter(index, lineId);
    if (ways.every((line) => facts.impossible(line.conditions))) continue;
    const line = index.lines.get(lineId ?? "");
    const after = line ? `after ${lineName(line)}` : "at the start";
    findings.push({
      kind: "stuck",
      certain: false,
      message:
        kind === "replies"
          ? `Every reply ${after} has a condition, so the player may find none of them open.`
          : `Everything that could be said ${after} has a condition, so the conversation stops when none of them holds.`,
      place: at(lineId),
    });
  }
  if (!complete) return findings;

  // Where every card leads on otherwise, the person can leave from any
  // replies, so only a loop without replies holds them.
  const moves = new Map(
    [...walk.moves].map(([key, move]) => [
      key,
      { ...move, stops: move.stops || (!canStop && move.offersReplies) },
    ]),
  );
  const loopLines = new Set(loops(moves).map((key) => moves.get(key)!.lineId));
  for (const lineId of loopLines) {
    const line = index.lines.get(lineId ?? "");
    const from = line ? lineName(line) : "its start";
    findings.push({
      kind: "loop",
      certain: cards !== null,
      message: canStop
        ? `From ${from}, the conversation goes round for ever and never reaches an ending.`
        : `From ${from}, the conversation goes round for ever without a reply to choose.`,
      place: at(lineId),
    });
  }
  return findings;
}

const waysAfter = (index: IndexedConversation, lineId: string | null) =>
  (["PASS", "FAIL"] as const).flatMap((outcome) => {
    const following = whatFollows(index, lineId, outcome);
    return following.kind === "replies"
      ? following.replies
      : following.kind === "lines"
        ? following.lines
        : [];
  });

/** A conversation without lines is a dead end for a card that needs it. */
function emptyFinding(
  source: CheckedConversation,
  cards: readonly ConversationCard[] | null,
): StoryFinding[] {
  const card = cards?.find((c) => !c.leadsOtherwise);
  if (!card || source.lines.length > 0) return [];
  return [
    {
      kind: "dead-end",
      certain: true,
      message: `The conversation ${quoted(source.name)} has no lines, and the quest ${quoted(card.questName)} doesn't say where to go from there.`,
      place: { kind: "line", conversationId: source.id, lineId: null },
    },
  ];
}

/**
 * Conditions that can never hold, and lines nobody reaches for another
 * reason. What follows an unreached line isn't reported again.
 */
function unreachedLines(
  index: IndexedConversation,
  walk: ConversationWalk,
  facts: Facts,
  at: (lineId: string) => StoryPlace,
): StoryFinding[] {
  const findings: StoryFinding[] = [];
  for (const [parentId, children] of index.children) {
    if (parentId !== null && !walk.reached.has(parentId)) continue;
    for (const line of children) {
      const impossible = facts.impossible(line.conditions);
      if (impossible) {
        const name = lineName(line);
        findings.push(
          neverTrue(
            impossible,
            name[0]!.toUpperCase() + name.slice(1),
            at(line.id),
          ),
        );
      } else if (!walk.reached.has(line.id)) {
        const first = children.find(
          (other) =>
            other !== line &&
            other.kind !== "SECTION" &&
            walk.reached.has(other.id) &&
            facts.always(other.conditions),
        );
        findings.push({
          kind: "unreachable",
          certain: true,
          message:
            line.kind === "SECTION" || !first
              ? `Nothing leads to ${lineName(line)}, so the player never gets there.`
              : `Nobody ever reaches ${lineName(line)}, because ${lineName(first)} always comes first.`,
          place: at(line.id),
        });
      }
    }
  }
  return findings;
}

function factFindings(story: CheckedStory): StoryFinding[] {
  const byId = (uses: readonly { fact: FactRef }[]) =>
    new Map(uses.map(({ fact }) => [fact.id, fact]));
  const checked = byId(conditionsIn(story));
  const changed = byId(outcomesIn(story));
  const finding = (
    kind: "never-changed" | "never-checked",
    fact: FactRef,
    message: string,
  ): StoryFinding => ({
    kind,
    certain: false,
    message,
    place: { kind: "fact", factId: fact.id, name: fact.name },
  });
  return [
    ...[...checked.values()]
      .filter((fact) => !changed.has(fact.id))
      .map((fact) =>
        finding(
          "never-changed",
          fact,
          `Conditions check ${quoted(fact.name)}, but nothing in the story changes it. That is fine when the game decides it.`,
        ),
      ),
    ...[...changed.values()]
      .filter((fact) => !checked.has(fact.id))
      .map((fact) =>
        finding(
          "never-checked",
          fact,
          `The story changes ${quoted(fact.name)}, but no condition checks it. That is fine when the game uses it.`,
        ),
      ),
  ];
}
