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
 * - A condition on a fact that nothing changes may hold or not, because the
 *   game decides it. A problem that shows only when one goes a certain way is
 *   a possible one.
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
  anyValue,
  conditionHolds,
  factPhrase,
  numbersAround,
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
  /** Conditions and outcomes read for one check. */
  uses: 200_000,
  /**
   * The work of one check, counted in places and conditions looked at. It
   * applies to each of the check's three parts: what could happen, what could
   * happen whatever the game decides, and the list of problems.
   */
  steps: 10_000_000,
  /**
   * The points of play and the ways between them that a check keeps in memory
   * for each of its first two parts. A line can count once for every choice
   * that led to it.
   */
  states: 500_000,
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

// ── How much work a check does ────────────────────────────────────────────

class OutOfSteps extends Error {}

/** Steps after which a check gives way, a few milliseconds of work. */
const STEPS_IN_A_TURN = 5_000;

/** Counts the work of a check, and stops one that does too much. */
class Budget {
  private left: number;
  private thisTurn = 0;

  constructor(
    steps: number,
    /** How many more things may be kept in memory. */
    private room: number = Infinity,
  ) {
    this.left = steps;
  }

  keep(states: number): void {
    this.room -= states;
    if (this.room < 0) throw new OutOfSteps();
  }

  /** Makes room again for what is no longer kept. */
  drop(states: number): void {
    this.room += states;
  }

  spend(steps = 1): void {
    this.left -= steps;
    this.thisTurn += steps;
    if (this.left < 0) throw new OutOfSteps();
  }

  /** Starts counting again. */
  renew(steps: number): void {
    this.left = steps;
  }

  /** Whether to give way now; true once for each turn. */
  turnIsOver(): boolean {
    if (this.thisTurn < STEPS_IN_A_TURN) return false;
    this.thisTurn = 0;
    return true;
  }
}

// ── Values a fact could have ──────────────────────────────────────────────

/** The values a fact could have: those given, and any number up or down. */
class PossibleValues {
  private readonly given: Set<FactValue>;
  /** The given numbers in order; those added since are at the end. */
  private numbers: number[] = [];
  private inOrder = true;
  /** Something adds, so any number above the lowest is possible. */
  private up = false;
  /** Something subtracts, so any number below the highest is possible. */
  private down = false;

  constructor(
    { type, startValue }: FactRef,
    private readonly budget: Budget,
  ) {
    this.given = new Set([startValue]);
    if (type === "NUMBER") this.numbers.push(Number(startValue));
  }

  /** Allows for an outcome; true when it makes a new value possible. */
  allow({ operator, value }: FactOutcome): boolean {
    if (operator === "SET") {
      if (this.given.has(value)) return false;
      this.given.add(value);
      if (typeof value === "number") {
        this.numbers.push(value);
        this.inOrder = false;
      }
      return true;
    }
    const step = operator === "ADD" ? Number(value) : -Number(value);
    if (step === 0 || (step > 0 ? this.up : this.down)) return false;
    if (step > 0) this.up = true;
    else this.down = true;
    return true;
  }

  /**
   * Values that stand for all possible ones: whatever the conditions, all on
   * this fact, say of every other possible value, they say of one of these.
   */
  telling(conditions: readonly FactCondition[]): FactValue[] {
    this.budget.spend(conditions.length);
    const type = conditions[0]!.fact.type;
    if (type === "BOOLEAN") return [...this.given];
    const all = anyValue(type, conditions);
    if (type === "TEXT") {
      const named = [...new Set(all)].filter((value) => this.given.has(value));
      // Its last item is any text that no condition names.
      return named.length < this.given.size ? [...named, all.at(-1)!] : named;
    }
    this.sortNumbers();
    const lowest = this.down ? -Infinity : this.numbers[0]!;
    const highest = this.up ? Infinity : this.numbers.at(-1)!;
    const anyBetween = this.up || this.down;
    const marks = [
      ...new Set(conditions.map(({ value }) => Number(value))),
    ].sort((a, b) => a - b);
    const found: number[] = [];
    // The conditions say the same of every number between two marks.
    for (let i = 0; i <= marks.length; i++) {
      const from = marks[i - 1] ?? -Infinity;
      const to = marks[i] ?? Infinity;
      const given = this.firstAbove(from);
      if (given !== undefined && given < to) {
        found.push(given);
      } else if (anyBetween) {
        const between = [
          ...(from === -Infinity ? [] : [numbersAround([from])[2]!]),
          ...(to === Infinity ? [] : [numbersAround([to])[0]!]),
        ].find((n) => n > from && n < to && n >= lowest && n <= highest);
        if (between !== undefined) found.push(between);
      }
      if (
        to !== Infinity &&
        (this.given.has(to) || (anyBetween && to >= lowest && to <= highest))
      ) {
        found.push(to);
      }
    }
    return found;
  }

  private sortNumbers(): void {
    if (this.inOrder) return;
    this.budget.spend(Math.ceil(this.numbers.length / 10));
    this.numbers.sort((a, b) => a - b);
    this.inOrder = true;
  }

  private firstAbove(limit: number): number | undefined {
    let from = 0;
    let to = this.numbers.length;
    while (from < to) {
      const middle = (from + to) >> 1;
      if (this.numbers[middle]! > limit) to = middle;
      else from = middle + 1;
    }
    return this.numbers[from];
  }
}

const quoted = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  const short = line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
  return `"${short.replaceAll('"', "'")}"`;
};

const wordsOf = (conditions: readonly FactCondition[]) =>
  conditions.map((condition) => quoted(factPhrase(condition))).join(" and ");

/** The most work to do for one question before its answer is left out. */
const MOST_STEPS_FOR_ONE = 20_000;

function byFact(
  conditions: readonly FactCondition[],
): Map<string, FactCondition[]> {
  const groups = new Map<string, FactCondition[]>();
  for (const condition of conditions) {
    const group = groups.get(condition.fact.id);
    if (group) group.push(condition);
    else groups.set(condition.fact.id, [condition]);
  }
  return groups;
}

class Facts {
  private readonly possible = new Map<string, PossibleValues>();

  constructor(
    private readonly changed: ReadonlyMap<string, ChangedFact>,
    private readonly budget: Budget,
    /** Allows only for what could happen whatever the game decides. */
    private readonly whateverIsDecided: boolean,
  ) {
    for (const [id, { fact }] of changed) {
      this.possible.set(id, new PossibleValues(fact, budget));
    }
  }

  /** Allows for an outcome; true when it makes a new value possible. */
  allow(outcome: FactOutcome): boolean {
    this.budget.spend();
    return this.possible.get(outcome.fact.id)!.allow(outcome);
  }

  /** Whether the game decides one of the conditions. */
  gameDecides(conditions: readonly FactCondition[]): boolean {
    return conditions.some(({ fact }) => !this.changed.has(fact.id));
  }

  /** Values that stand for all that a fact could have; see `telling`. */
  private values(id: string, onFact: readonly FactCondition[]): FactValue[] {
    const possible = this.possible.get(id);
    if (possible) return possible.telling(onFact);
    this.budget.spend(onFact.length);
    return anyValue(onFact[0]!.fact.type, onFact);
  }

  /** The conditions that can't hold together, or null when all could. */
  impossible(conditions: readonly FactCondition[]): FactCondition[] | null {
    if (conditions.length === 0) return null;
    const neverHolds = (condition: FactCondition) =>
      !this.values(condition.fact.id, [condition]).some((value) =>
        conditionHolds(value, condition),
      );
    const alone = conditions.find(neverHolds);
    if (alone) return [alone];
    if (conditions.length === 1) return null;
    for (const [id, onFact] of byFact(conditions)) {
      if (onFact.length === 1) continue;
      const values = this.values(id, onFact);
      this.budget.spend(values.length);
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

  /** Whether play can go where these conditions are needed. */
  couldHold(conditions: readonly FactCondition[]): boolean {
    return (
      !(this.whateverIsDecided && this.gameDecides(conditions)) &&
      !this.impossible(conditions)
    );
  }

  /** Whether the conditions hold whatever happened before. */
  always(conditions: readonly FactCondition[]): boolean {
    return conditions.every((condition) =>
      this.values(condition.fact.id, [condition]).every((value) =>
        conditionHolds(value, condition),
      ),
    );
  }

  /**
   * Of lines where the first whose conditions hold is said, those that could
   * be.
   */
  couldBeSaid(lines: readonly PlayLine[]): PlayLine[] {
    const said: PlayLine[] = [];
    const comesFirst = this.couldComeFirst(
      lines.map((line) => line.conditions),
    );
    for (const [i, line] of lines.entries()) {
      this.budget.spend();
      // Where it is too much work to say, a line could be said, and isn't
      // counted on.
      const could = comesFirst(i) ?? !this.whateverIsDecided;
      if (could && this.couldHold(line.conditions)) said.push(line);
      if (this.hidesTheNext(line.conditions)) break;
    }
    return said;
  }

  /** Whether play never comes to a line after one with these conditions. */
  private hidesTheNext(conditions: readonly FactCondition[]): boolean {
    return (
      (this.whateverIsDecided && this.gameDecides(conditions)) ||
      this.always(conditions)
    );
  }

  /**
   * Whether one of the alternatives holds whatever happened before; null when
   * it takes too much work to say. `known` holds facts whose value is certain
   * here.
   */
  oneHolds(
    alternatives: readonly (readonly FactCondition[])[],
    known: ReadonlyMap<string, FactValue>,
  ): boolean | null {
    const values = this.valuesFor(alternatives.flat());
    for (const [id, value] of known) {
      if (values.has(id)) values.set(id, [value]);
    }
    const limit = { left: MOST_STEPS_FOR_ONE };
    const none = this.noneHold(alternatives, values, limit);
    return none === null ? null : !none;
  }

  /**
   * For lines of which the first whose conditions hold is said: tells of each,
   * in order, whether it could be said at all. Null when that takes too much
   * work to say.
   */
  couldComeFirst(
    lines: readonly (readonly FactCondition[])[],
  ): (nth: number) => boolean | null {
    const values = this.valuesFor(lines.flat());
    const limit = { left: MOST_STEPS_FOR_ONE };
    return (nth) => {
      const holding = new Map(values);
      for (const condition of lines[nth]!) {
        const { id } = condition.fact;
        const now = holding
          .get(id)!
          .filter((v) => conditionHolds(v, condition));
        if (now.length === 0) return false;
        holding.set(id, now);
      }
      return this.noneHold(lines.slice(0, nth), holding, limit);
    };
  }

  /** Values that stand for all that each fact in the conditions could have. */
  private valuesFor(
    conditions: readonly FactCondition[],
  ): Map<string, FactValue[]> {
    return new Map(
      [...byFact(conditions)].map(([id, onFact]) => [
        id,
        this.values(id, onFact),
      ]),
    );
  }

  /**
   * Whether some of these values meet none of the alternatives; null when it
   * takes more work than `limit` leaves.
   */
  private noneHold(
    alternatives: readonly (readonly FactCondition[])[],
    values: Map<string, FactValue[]>,
    limit: { left: number },
  ): boolean | null {
    const before = limit.left;
    /**
     * Looks for values with which no alternative from `nth` on holds, among
     * those in `values`; null when it gives up.
     */
    const noneHolds = (nth: number): boolean | null => {
      const conditions = alternatives[nth];
      if (!conditions) return true;
      const failing = conditions.map((condition) => {
        const now = values.get(condition.fact.id)!;
        limit.left -= now.length;
        return now.filter((value) => !conditionHolds(value, condition));
      });
      if (limit.left <= 0) return null;
      const already = conditions.some(
        ({ fact }, i) => failing[i]!.length === values.get(fact.id)!.length,
      );
      if (already) return noneHolds(nth + 1);
      let gaveUp = false;
      for (const [i, { fact }] of conditions.entries()) {
        if (failing[i]!.length === 0) continue;
        const before = values.get(fact.id)!;
        values.set(fact.id, failing[i]!);
        const found = noneHolds(nth + 1);
        values.set(fact.id, before);
        if (found) return true;
        if (found === null) {
          gaveUp = true;
          break;
        }
      }
      return gaveUp ? null : false;
    };
    const none = noneHolds(0);
    this.budget.spend(before - limit.left);
    return none;
  }

  /** The value a fact keeps once it has it, if there is one. */
  lastingValue(fact: FactRef): FactValue | null {
    return this.changed.get(fact.id)?.lastingValue ?? null;
  }
}

// ── What could happen in a conversation ───────────────────────────────────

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
  /** What could follow each line play comes to, by outcomeIn. */
  waysAfter: Map<string, WaysOn>;
  /**
   * The states of play and where each leads, for finding loops. `stops` says
   * whether play could stop or leave the conversation there.
   */
  moves: Map<string, Move>;
  /** How many points and ways between them `moves` holds. */
  states: number;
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
  budget: Budget,
): Map<string, FactValue> {
  const known = new Map<string, FactValue>();
  const note = ({ fact, value }: FactCondition | FactOutcome) => {
    if (facts.lastingValue(fact) === value) known.set(fact.id, value);
  };
  let line = conversation.lines.get(lineId ?? "");
  while (line) {
    budget.spend(1 + line.outcomes.length + line.conditions.length);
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

/** What could come after a line, or be chosen there. */
interface WaysOn {
  kind: "replies" | "lines" | "nothing";
  /** Those that could be said or chosen, in order. */
  open: readonly PlayLine[];
  /** Whether every one of them could be shut. */
  couldBeShut: boolean;
}

function* walkConversation(
  { index: conversation, jumpTargets, above }: ConversationInCheck,
  facts: Facts,
  budget: Budget,
): Generator<void, ConversationWalk> {
  const walk: ConversationWalk = {
    reached: new Set(),
    endings: new Set(),
    runsOut: new Map(),
    shut: new Map(),
    offersReplies: false,
    waysAfter: new Map(),
    moves: new Map(),
    states: 0,
  };
  const start: Point = {
    at: "after",
    lineId: startOf(conversation),
    outcome: null,
    chosenFrom: null,
  };
  if (start.lineId !== null) walk.reached.add(start.lineId);
  const waiting = [start];
  /** Each point's key once, so that every way to it shares the text. */
  const seen = new Map([[pointKey(start), pointKey(start)]]);

  /** Whether the ways on could all be shut, which is noted for the report. */
  const couldBeShut = (
    lineId: string | null,
    kind: "lines" | "replies",
    ways: readonly PlayLine[],
  ) => {
    if (ways.some((line) => facts.always(line.conditions))) return false;
    if (ways.every((line) => facts.impossible(line.conditions))) return true;
    const oneHolds = facts.oneHolds(
      ways.map((line) => line.conditions),
      knownAfter(conversation, jumpTargets, facts, lineId, budget),
    );
    if (oneHolds === false) walk.shut.set(lineId, kind);
    return oneHolds !== true;
  };
  /** What follows, worked out once however play comes there. */
  const waysAfter = (
    lineId: string | null,
    outcome: "PASS" | "FAIL" | null,
  ): WaysOn => {
    const key = outcomeIn({ lineId, outcome });
    const before = walk.waysAfter.get(key);
    if (before) return before;
    const following = whatFollows(conversation, lineId, outcome);
    let ways: WaysOn = { kind: "nothing", open: [], couldBeShut: false };
    if (following.kind === "replies") {
      const { kind, replies } = following;
      budget.spend(replies.length);
      ways = {
        kind,
        open: replies.filter((line) => facts.couldHold(line.conditions)),
        couldBeShut: couldBeShut(lineId, kind, replies),
      };
    } else if (following.kind === "lines") {
      const { kind, lines } = following;
      ways = {
        kind,
        open: facts.couldBeSaid(lines),
        couldBeShut: couldBeShut(lineId, kind, lines),
      };
    }
    walk.waysAfter.set(key, ways);
    return ways;
  };

  for (let point = waiting.pop(); point; point = waiting.pop()) {
    if (budget.turnIsOver()) yield;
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
      const known = seen.get(key);
      move.to.push(known ?? key);
      walk.states += known === undefined ? 2 : 1;
      budget.keep(known === undefined ? 2 : 1);
      if (known !== undefined) return;
      seen.set(key, key);
      waiting.push(next);
    };
    const after = (id: string, passed: "PASS" | "FAIL" | null = null) =>
      goTo({ at: "after", lineId: id, outcome: passed, chosenFrom });
    const offer = (id: string | null) =>
      goTo({ at: "replies", lineId: id, outcome: null, chosenFrom: null });

    const ways = waysAfter(lineId, outcome);
    if (point.at === "replies") {
      walk.offersReplies = true;
      for (const reply of ways.open) {
        walk.reached.add(reply.id);
        goTo({
          at: "after",
          lineId: reply.id,
          outcome: null,
          chosenFrom: lineId,
        });
      }
      const back = above(lineId);
      if (ways.open.length > 0 && back !== null) offer(back);
      move.stops = ways.couldBeShut;
      continue;
    }
    if (ways.kind === "replies") {
      offer(lineId);
      continue;
    }
    if (ways.kind === "nothing") {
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
    move.stops = ways.couldBeShut;
    for (const line of ways.open) {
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
    }
  }
  return walk;
}

/**
 * The items from which none that `stops` can be reached, in the given order.
 * `to` gives where each leads.
 */
function* trapped<K>(
  items: ReadonlyMap<K, { to: readonly K[]; stops: boolean }>,
  budget: Budget,
): Generator<void, K[]> {
  const from = new Map<K, K[]>();
  const free = new Set<K>();
  const waiting: K[] = [];
  for (const [key, { to, stops }] of items) {
    budget.spend(1 + to.length);
    if (budget.turnIsOver()) yield;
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
    budget.spend();
    if (budget.turnIsOver()) yield;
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
function* loops<K>(
  items: ReadonlyMap<K, { to: readonly K[]; stops: boolean }>,
  budget: Budget,
): Generator<void, K[]> {
  const found: K[] = [];
  const reported = new Set<K>();
  for (const key of yield* trapped(items, budget)) {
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
      budget.spend();
      if (budget.turnIsOver()) yield;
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
    const open = paths.filter((path) => facts.couldHold(path.conditions));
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

function* walkQuest(
  script: PlayScript,
  facts: Facts,
  walkOf: (conversationId: string | undefined) => ConversationWalk,
  budget: Budget,
): Generator<void, QuestWalk> {
  const walk: QuestWalk = { reached: new Set(), moves: new Map() };
  const waiting = [...script.startNodeIds];
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (walk.reached.has(id)) continue;
    if (budget.turnIsOver()) yield;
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
  /** The line above whose replies the person can go back to. */
  above: (lineId: string | null) => string | null;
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
  waysAfter: new Map(),
  moves: new Map(),
  states: 0,
};

/** A story prepared for checking. */
interface PreparedStory {
  conversations: ReadonlyMap<string, ConversationInCheck>;
  quests: ReadonlyMap<string, QuestInCheck>;
  /** The facts that some condition checks, by id. */
  checked: ReadonlyMap<string, FactRef>;
  /** The facts that some outcome changes, by id. */
  changed: ReadonlyMap<string, ChangedFact>;
}

interface ChangedFact {
  fact: FactRef;
  /**
   * The only value outcomes ever give the fact, or null. Once it has that
   * value, it keeps it.
   */
  lastingValue: FactValue | null;
}

function* prepare(story: CheckedStory): Generator<void, PreparedStory> {
  const checked = new Map<string, FactRef>();
  const changed = new Map<string, ChangedFact>();
  const note = (part: {
    conditions?: readonly FactCondition[];
    outcomes: readonly FactOutcome[];
  }) => {
    for (const { fact } of part.conditions ?? []) checked.set(fact.id, fact);
    for (const { fact, operator, value } of part.outcomes) {
      const only = changed.get(fact.id)?.lastingValue;
      changed.set(fact.id, {
        fact,
        lastingValue:
          operator === "SET" && (only === undefined || only === value)
            ? value
            : null,
      });
    }
  };
  const conversations = new Map<string, ConversationInCheck>();
  for (const source of story.conversations) {
    const index = indexConversation(source);
    const backTo = new Map<string | null, string | null>();
    conversations.set(source.id, {
      source,
      index,
      jumpTargets: new Set(
        source.lines.flatMap((line) =>
          line.goesToId === null ? [] : [line.goesToId],
        ),
      ),
      above: (lineId) => {
        const known = backTo.get(lineId);
        if (known !== undefined) return known;
        const above = repliesAbove(index, lineId);
        backTo.set(lineId, above);
        return above;
      },
    });
    source.lines.forEach(note);
    yield;
  }
  const quests = new Map<string, QuestInCheck>();
  for (const source of story.quests) {
    const script = playScript({ quest: source, conversations: [] });
    quests.set(source.id, { source, script });
    source.nodes.forEach(note);
    source.paths.forEach(note);
    yield;
  }
  return { conversations, quests, checked, changed };
}

/** Works out everything that could happen, a quest or conversation at a time. */
class StoryWalk {
  readonly facts: Facts;
  readonly conversationWalks = new Map<string, ConversationWalk>();
  readonly questWalks = new Map<string, QuestWalk>();

  constructor(
    readonly story: PreparedStory,
    readonly budget: Budget,
    { whateverIsDecided }: { whateverIsDecided: boolean },
  ) {
    this.facts = new Facts(story.changed, budget, whateverIsDecided);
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
    const { conversations, quests } = this.story;
    for (const [id, { source }] of conversations) {
      for (const line of source.lines) {
        for (const { fact } of line.conditions) link(checkedBy, fact.id, id);
      }
    }
    for (const [id, { source }] of quests) {
      for (const path of source.paths) {
        for (const { fact } of path.conditions) link(checkedBy, fact.id, id);
      }
      for (const { conversation } of source.nodes) {
        if (conversation) link(usedBy, conversation.id, id);
      }
    }

    const due = new Set([...conversations.keys(), ...quests.keys()]);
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
      const conversation = conversations.get(id);
      if (conversation) {
        const earlier = this.conversationWalks.get(id);
        const walk = yield* walkConversation(
          conversation,
          this.facts,
          this.budget,
        );
        this.conversationWalks.set(id, walk);
        this.budget.drop(earlier?.states ?? 0);
        usedBy.get(id)?.forEach((questId) => due.add(questId));
        for (const lineId of walk.reached) {
          allow(conversation.index.lines.get(lineId)!.outcomes);
        }
      } else {
        const { script } = quests.get(id)!;
        const walk = yield* walkQuest(
          script,
          this.facts,
          this.walkOf,
          this.budget,
        );
        this.questWalks.set(id, walk);
        for (const nodeId of walk.reached) {
          const node = script.nodes.get(nodeId)!;
          allow(node.outcomes);
          if (node.kind === "CONVERSATION") continue;
          for (const path of offeredPaths(script, node)) {
            if (this.facts.couldHold(path.conditions)) allow(path.outcomes);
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
  ENDING: "outcome",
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

/** Walks a story to the end; false when that takes too many steps. */
function* finishes(walk: StoryWalk): Generator<void, boolean> {
  try {
    yield* walk.run();
    return true;
  } catch (error) {
    if (!(error instanceof OutOfSteps)) throw error;
    return false;
  }
}

/**
 * Checks a story. It gives way every few milliseconds, so that a server can
 * answer other requests in between.
 */
export function* checkStory(
  story: CheckedStory,
  limits: {
    steps: number;
    states: number;
    findings: number;
  } = STORY_CHECK_LIMITS,
): Generator<void, StoryCheck> {
  const prepared = yield* prepare(story);
  const could = new StoryWalk(
    prepared,
    new Budget(limits.steps, limits.states),
    {
      whateverIsDecided: false,
    },
  );
  let complete = (yield* finishes(could)) && story.complete;
  let would = could;
  if ([...prepared.checked.keys()].some((id) => !prepared.changed.has(id))) {
    would = new StoryWalk(prepared, new Budget(limits.steps, limits.states), {
      whateverIsDecided: true,
    });
    // One that stops early leaves problems possible that are certain.
    yield* finishes(would);
  }
  const walks: Walks = { could, would };

  const findings: StoryFinding[] = [];
  could.budget.renew(STORY_CHECK_LIMITS.steps);
  try {
    for (const quest of prepared.quests.values()) {
      findings.push(...(yield* questFindings(quest, walks, complete)));
      yield;
    }
    const cards = conversationCards(walks);
    for (const conversation of prepared.conversations.values()) {
      findings.push(
        ...(yield* conversationFindings(
          conversation,
          walks,
          cards.get(conversation.source.id) ?? null,
          complete,
        )),
      );
      yield;
    }
  } catch (error) {
    if (!(error instanceof OutOfSteps)) throw error;
    complete = false;
  }
  if (complete) findings.push(...factFindings(prepared));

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

interface Walks {
  /** Everything that could happen. */
  could: StoryWalk;
  /** What could happen whatever the game decides. */
  would: StoryWalk;
}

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

function* questFindings(
  { source, script }: QuestInCheck,
  { could, would }: Walks,
  complete: boolean,
): Generator<void, StoryFinding[]> {
  const { facts, walkOf, budget } = could;
  const { conversations } = could.story;
  const walk = could.questWalks.get(source.id);
  if (!walk) return [];
  const surely = would.questWalks.get(source.id)?.reached;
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
  const deadEnd = (message: string, place: StoryPlace, certain: boolean) =>
    findings.push({ kind: "dead-end", certain, message, place });
  /** Cards that another finding explains why nobody reaches. */
  const explained = new Set<string>();

  for (const node of [...script.nodes.values()].sort(
    (a, b) => a.x - b.x || a.y - b.y,
  )) {
    if (!walk.reached.has(node.id)) continue;
    if (budget.turnIsOver()) yield;
    const certain = surely?.has(node.id) ?? false;
    const paths = script.paths.get(node.id) ?? [];
    budget.spend(1 + paths.length);
    if (node.kind === "STEP" && offeredPaths(script, node).length === 0) {
      deadEnd(
        `Nothing follows ${cardName(node)}, and it isn't an ending.`,
        onCard(node),
        certain,
      );
    }
    if (node.kind === "CHOICE") {
      if (paths.length === 0) {
        deadEnd(
          `${capital(cardName(node))} has no options.`,
          onCard(node),
          certain,
        );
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
            certain && would.facts.couldHold(path.conditions),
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
        deadEnd("This card has no conversation yet.", onCard(node), certain);
        continue;
      }
      const talk = walkOf(conversation.source.id);
      const surelyEnds = would.walkOf(conversation.source.id).endings;
      for (const endingId of talk.endings) {
        if (leadsAfterEnding(script, node.id, endingId) !== null) continue;
        const ending = conversation.index.lines.get(endingId)!;
        deadEnd(
          `The quest doesn't say what follows when ${cardName(node)} ends with ${quoted(ending.text)}.`,
          onCard(node),
          certain && surelyEnds.has(endingId),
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

  for (const id of yield* loops(walk.moves, budget)) {
    const node = script.nodes.get(id)!;
    findings.push({
      kind: "loop",
      certain: surely?.has(id) ?? false,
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
  /** Whether it could be reached whatever the game decides. */
  certain: boolean;
}

/** The reachable cards of every conversation that some card uses. */
function conversationCards({
  could,
  would,
}: Walks): Map<string, ConversationCard[]> {
  const cards = new Map<string, ConversationCard[]>();
  for (const { source, script } of could.story.quests.values()) {
    const reached = could.questWalks.get(source.id)?.reached;
    const surely = would.questWalks.get(source.id)?.reached;
    for (const node of source.nodes) {
      if (!node.conversation) continue;
      const { id } = node.conversation;
      if (!cards.has(id)) cards.set(id, []);
      if (!reached?.has(node.id)) continue;
      cards.get(id)!.push({
        questName: source.name,
        leadsOtherwise: leadsOtherwise(script, node.id) !== null,
        certain: surely?.has(node.id) ?? false,
      });
    }
  }
  return cards;
}

/** `cards` is null for a conversation that no quest uses. */
function* conversationFindings(
  { source, index }: ConversationInCheck,
  { could, would }: Walks,
  cards: readonly ConversationCard[] | null,
  complete: boolean,
): Generator<void, StoryFinding[]> {
  const { facts, budget } = could;
  const surely = would.conversationWalks.get(source.id);
  const walk = could.conversationWalks.get(source.id);
  if (!walk || source.lines.length === 0) return emptyFinding(source, cards);
  const at = (lineId: string | null): StoryPlace => ({
    kind: "line",
    conversationId: source.id,
    lineId,
  });
  const findings: StoryFinding[] = [];

  if (complete) {
    findings.push(...(yield* unreachedLines(index, walk, could, at)));
  }

  // A card that leads on otherwise takes over when the conversation stops.
  const stopsIn = cardThatStops(cards);
  const canStop = cards === null || stopsIn !== null;
  if (canStop) {
    for (const [key, { lineId, outcome }] of walk.runsOut) {
      budget.spend();
      const line = index.lines.get(lineId ?? "");
      if (!line) continue;
      const where =
        outcome === null
          ? `Nothing follows ${lineName(line)}`
          : `Nothing follows when ${lineName(line)} ${outcome === "PASS" ? "passes" : "fails"}`;
      findings.push({
        kind: "dead-end",
        certain: (stopsIn?.certain && surely?.runsOut.has(key)) ?? false,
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
    if (budget.turnIsOver()) yield;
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
  // Its cards are held up, or only those that don't lead on otherwise.
  const holdsUp = canStop
    ? (stopsIn?.certain ?? false)
    : (cards ?? []).some((card) => card.certain);
  const loopLines = new Set(
    (yield* loops(moves, budget)).map((key) => moves.get(key)!.lineId),
  );
  for (const lineId of loopLines) {
    const line = index.lines.get(lineId ?? "");
    const from = line ? lineName(line) : "its start";
    findings.push({
      kind: "loop",
      certain:
        holdsUp && (lineId === null || (surely?.reached.has(lineId) ?? false)),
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

/** A card where nothing follows when its conversation just stops. */
const cardThatStops = (cards: readonly ConversationCard[] | null) => {
  const stop = cards?.filter((card) => !card.leadsOtherwise) ?? [];
  return stop.find((card) => card.certain) ?? stop[0] ?? null;
};

/** A conversation without lines is a dead end for a card that needs it. */
function emptyFinding(
  source: CheckedConversation,
  cards: readonly ConversationCard[] | null,
): StoryFinding[] {
  const card = cardThatStops(cards);
  if (!card || source.lines.length > 0) return [];
  return [
    {
      kind: "dead-end",
      certain: card.certain,
      message: `The conversation ${quoted(source.name)} has no lines, and the quest ${quoted(card.questName)} doesn't say where to go from there.`,
      place: { kind: "line", conversationId: source.id, lineId: null },
    },
  ];
}

/**
 * The lines after `parentId` that play comes to only when none that could be
 * said before them is, each with the one that always is; null when that isn't
 * one line alone.
 */
function linesBefore(
  index: IndexedConversation,
  walk: ConversationWalk,
  facts: Facts,
  parentId: string | null,
): Map<string, PlayLine | null> {
  const before = new Map<string, PlayLine | null>();
  for (const outcome of [null, "PASS", "FAIL"] as const) {
    const ways = walk.waysAfter.get(outcomeIn({ lineId: parentId, outcome }));
    const following = whatFollows(index, parentId, outcome);
    if (!ways || following.kind !== "lines") continue;
    const open = new Set(ways.open);
    let someBefore = false;
    let alwaysFirst: PlayLine | null = null;
    for (const line of following.lines) {
      if (someBefore) {
        const known = before.get(line.id);
        before.set(
          line.id,
          known === undefined || known === alwaysFirst ? alwaysFirst : null,
        );
      }
      if (!open.has(line)) continue;
      someBefore = true;
      if (facts.always(line.conditions)) alwaysFirst ??= line;
    }
  }
  return before;
}

/**
 * Conditions that can never hold, and lines nobody reaches for another
 * reason. What follows an unreached line isn't reported again.
 */
function* unreachedLines(
  index: IndexedConversation,
  walk: ConversationWalk,
  { facts, budget }: StoryWalk,
  at: (lineId: string) => StoryPlace,
): Generator<void, StoryFinding[]> {
  const findings: StoryFinding[] = [];
  for (const [parentId, children] of index.children) {
    if (parentId !== null && !walk.reached.has(parentId)) continue;
    const before = linesBefore(index, walk, facts, parentId);
    for (const line of children) {
      budget.spend();
      if (budget.turnIsOver()) yield;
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
        const first = before.get(line.id);
        findings.push({
          kind: "unreachable",
          certain: true,
          message:
            first === undefined
              ? `Nothing leads to ${lineName(line)}, so the player never gets there.`
              : `Nobody ever reaches ${lineName(line)}, because ${first ? lineName(first) : "a line before it"} always comes first.`,
          place: at(line.id),
        });
      }
    }
  }
  return findings;
}

function factFindings({ checked, changed }: PreparedStory): StoryFinding[] {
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
      .map(({ fact }) => fact)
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
