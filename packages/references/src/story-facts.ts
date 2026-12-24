/**
 * Story facts: what a story remembers, such as "Met the ferryman" or a
 * companion's approval. Quests and conversations check them in conditions and
 * change them with outcomes.
 *
 * Conditions and outcomes also have a form in words, such as "Approval is at
 * least 5". factPhrase writes it and readPhrase reads
 * it back. The database function story_facts_read_phrase reads the same form;
 * change them together.
 */

export type FactType = "BOOLEAN" | "NUMBER" | "TEXT";
export type FactValue = boolean | number | string;

export type FactConditionOperator =
  "EQUALS" | "NOT_EQUALS" | "AT_LEAST" | "AT_MOST" | "MORE_THAN" | "LESS_THAN";
export type FactOutcomeOperator = "SET" | "ADD" | "SUBTRACT";
export type FactOperator = FactConditionOperator | FactOutcomeOperator;

/** What a condition or outcome needs to know about its fact. */
export interface FactRef {
  id: string;
  name: string;
  type: FactType;
  /** The value when the story starts. */
  startValue: FactValue;
}

export interface FactCondition {
  fact: FactRef;
  operator: FactConditionOperator;
  value: FactValue;
}

export interface FactOutcome {
  fact: FactRef;
  operator: FactOutcomeOperator;
  value: FactValue;
}

export const FACT_LIMITS = {
  name: 200,
  /** The longest text a text fact holds. */
  text: 200,
  /** The largest number, and the smallest with a minus. */
  number: 1_000_000_000,
  decimals: 3,
} as const;

export const CONDITION_OPERATORS: Record<
  FactType,
  readonly FactConditionOperator[]
> = {
  // "Is no" is EQUALS false.
  BOOLEAN: ["EQUALS"],
  NUMBER: [
    "EQUALS",
    "NOT_EQUALS",
    "AT_LEAST",
    "AT_MOST",
    "MORE_THAN",
    "LESS_THAN",
  ],
  TEXT: ["EQUALS", "NOT_EQUALS"],
};

export const OUTCOME_OPERATORS: Record<
  FactType,
  readonly FactOutcomeOperator[]
> = {
  BOOLEAN: ["SET"],
  NUMBER: ["SET", "ADD", "SUBTRACT"],
  TEXT: ["SET"],
};

export function isConditionOperator(
  operator: FactOperator,
): operator is FactConditionOperator {
  return operator !== "SET" && operator !== "ADD" && operator !== "SUBTRACT";
}

/** Names match when their keys are equal. */
export function factNameKey(name: string): string {
  return name.trim().toLowerCase();
}

/** The value a fact starts with when its author chose none. */
export function defaultStartValue(type: FactType): FactValue {
  return type === "BOOLEAN" ? false : type === "NUMBER" ? 0 : "";
}

const DECIMAL_STEPS = 10 ** FACT_LIMITS.decimals;

/** A sum without the error of binary fractions: 0.1 + 0.2 is 0.3. */
const rounded = (value: number) => {
  const result = Math.round(value * DECIMAL_STEPS) / DECIMAL_STEPS;
  return result === 0 ? 0 : result;
};

/** Why a value doesn't suit a type, or null when it does. */
export function factValueProblem(
  type: FactType,
  value: unknown,
): string | null {
  switch (type) {
    case "BOOLEAN":
      return typeof value === "boolean" ? null : "must be yes or no";
    case "NUMBER":
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return "must be a number";
      }
      if (Math.abs(value) > FACT_LIMITS.number) {
        return `must be between -${FACT_LIMITS.number.toLocaleString("en-US")} and ${FACT_LIMITS.number.toLocaleString("en-US")}`;
      }
      return rounded(value) === value || value === 0
        ? null
        : `can have at most ${FACT_LIMITS.decimals} decimals`;
    case "TEXT":
      if (typeof value !== "string") return "must be text";
      return value.length <= FACT_LIMITS.text
        ? null
        : `can be at most ${FACT_LIMITS.text} characters`;
  }
}

/** A value as it is stored and exported. */
export function factValueText(value: FactValue): string {
  return String(value);
}

/** Reads factValueText back. */
export function readFactValue(type: FactType, text: string): FactValue {
  return type === "BOOLEAN"
    ? text === "true"
    : type === "NUMBER"
      ? Number(text)
      : text;
}

/** Whether a fact with this value meets a condition. */
export function conditionHolds(
  value: FactValue,
  { operator, value: wanted }: Pick<FactCondition, "operator" | "value">,
): boolean {
  switch (operator) {
    case "EQUALS":
      return value === wanted;
    case "NOT_EQUALS":
      return value !== wanted;
    case "AT_LEAST":
      return Number(value) >= Number(wanted);
    case "AT_MOST":
      return Number(value) <= Number(wanted);
    case "MORE_THAN":
      return Number(value) > Number(wanted);
    case "LESS_THAN":
      return Number(value) < Number(wanted);
  }
}

/** A fact's value after an outcome. */
export function applyOutcome(
  value: FactValue,
  { operator, value: by }: Pick<FactOutcome, "operator" | "value">,
): FactValue {
  if (operator === "SET") return by;
  const step = Number(by);
  return rounded(Number(value) + (operator === "ADD" ? step : -step));
}

// ── In words ──────────────────────────────────────────────────────────────

const NO = ": no";

const CONDITION_WORDS: Record<FactConditionOperator, string> = {
  EQUALS: "is",
  NOT_EQUALS: "is not",
  AT_LEAST: "is at least",
  AT_MOST: "is at most",
  MORE_THAN: "is more than",
  LESS_THAN: "is less than",
};
const OUTCOME_WORDS: Record<FactOutcomeOperator, string> = {
  SET: "becomes",
  ADD: "goes up by",
  SUBTRACT: "goes down by",
};

/** What an operator is called, such as "is at least". */
export function operatorWords(operator: FactOperator): string {
  return isConditionOperator(operator)
    ? CONDITION_WORDS[operator]
    : OUTCOME_WORDS[operator];
}

/** What a condition or outcome says, such as "Approval is at least 5". */
export function factPhrase({
  fact,
  operator,
  value,
}: {
  fact: FactRef;
  operator: FactOperator;
  value: FactValue;
}): string {
  if (fact.type === "BOOLEAN") {
    return value === true ? fact.name : `${fact.name}${NO}`;
  }
  const shown = fact.type === "TEXT" ? `"${value}"` : factValueText(value);
  return `${fact.name} ${operatorWords(operator)} ${shown}`;
}

export type PhraseReading<F extends FactRef> = {
  fact: F;
  operator: FactOperator;
  value: FactValue;
};

/**
 * Reads what factPhrase writes. Null when the words name no fact, so they are
 * the name of a new yes/no fact. `facts` are the world's facts by factNameKey.
 * A fact whose whole name is the phrase wins, so a name may hold any words.
 */
export function readPhrase<F extends FactRef>(
  facts: ReadonlyMap<string, F>,
  phrase: string,
  part: "condition" | "outcome",
): PhraseReading<F> | null {
  const text = phrase.trim();
  const yesNo = part === "condition" ? "EQUALS" : "SET";
  const named = facts.get(factNameKey(text));
  if (named?.type === "BOOLEAN") {
    return { fact: named, operator: yesNo, value: true };
  }
  if (text.endsWith(NO)) {
    const fact = facts.get(factNameKey(text.slice(0, -NO.length)));
    if (fact?.type === "BOOLEAN") {
      return { fact, operator: yesNo, value: false };
    }
  }
  const words: Partial<Record<FactOperator, string>> =
    part === "condition" ? CONDITION_WORDS : OUTCOME_WORDS;
  let best: PhraseReading<F> | null = null;
  for (const [operator, between] of Object.entries(words) as [
    FactOperator,
    string,
  ][]) {
    // A name or a text can hold the same words, so every place is tried.
    const joint = ` ${between} `;
    for (
      let at = text.indexOf(joint);
      at >= 0;
      at = text.indexOf(joint, at + 1)
    ) {
      const fact = facts.get(text.slice(0, at).toLowerCase());
      if (!fact || fact.type === "BOOLEAN") continue;
      const value = readShownValue(fact.type, text.slice(at + joint.length));
      if (value === null) continue;
      if (!best || fact.name.length > best.fact.name.length) {
        best = { fact, operator, value };
      }
    }
  }
  return best;
}

/**
 * The name of the yes/no fact that a phrase is about when readPhrase finds
 * none, so "Met the smith: no" is about "Met the smith".
 */
export function newFactName(phrase: string): string {
  const text = phrase.trim();
  return (text.endsWith(NO) && text.slice(0, -NO.length).trim()) || text;
}

function readShownValue(type: FactType, shown: string): FactValue | null {
  if (type === "TEXT") {
    return shown.length >= 2 && shown.startsWith('"') && shown.endsWith('"')
      ? shown.slice(1, -1)
      : null;
  }
  return /^-?\d+(?:\.\d+)?$/.test(shown) &&
    factValueProblem("NUMBER", Number(shown)) === null
    ? Number(shown)
    : null;
}
