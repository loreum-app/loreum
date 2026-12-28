import {
  CONDITION_OPERATORS,
  OUTCOME_OPERATORS,
  readPhrase,
  factNameKey,
  type FactOperator,
} from "@loreum/references";
import type {
  Conversation,
  Quest,
  StoryCondition,
  StoryConditionOperator,
  StoryFact,
  StoryFactPlace,
  StoryFactRef,
  StoryFactType,
  StoryFactValue,
  StoryOutcome,
  StoryOutcomeOperator,
} from "@loreum/types";

/*
 * The story facts that quests and conversations check and change, as the
 * editors show them before the API answers.
 */

/** A condition or an outcome. */
export interface FactUse<O extends FactOperator> {
  fact: StoryFactRef;
  operator: O;
  value: StoryFactValue;
}

/** A condition or an outcome as a change sends it. */
export interface FactUseInput<O extends FactOperator> {
  factId: string;
  operator: O;
  value: StoryFactValue;
}

/** Finds a fact a change names. */
export type FactLookup = (id: string) => StoryFactRef | null;

export function factInputs<O extends FactOperator>(
  uses: readonly FactUse<O>[],
): FactUseInput<O>[] {
  return uses.map(({ fact, operator, value }) => ({
    factId: fact.id,
    operator,
    value,
  }));
}

/** Uses with their facts. One whose fact hasn't loaded is left out. */
export function factUses<O extends FactOperator>(
  inputs: readonly FactUseInput<O>[],
  factOf: FactLookup,
): FactUse<O>[] {
  return inputs.flatMap(({ factId, operator, value }) => {
    const fact = factOf(factId);
    return fact ? [{ fact, operator, value }] : [];
  });
}

/** The operators of a condition, or of an outcome, by the fact's type. */
export type OperatorsByType<O extends FactOperator> = Readonly<
  Record<StoryFactType, readonly O[]>
>;

export const FACT_OPERATORS: {
  conditions: OperatorsByType<StoryConditionOperator>;
  outcomes: OperatorsByType<StoryOutcomeOperator>;
} = { conditions: CONDITION_OPERATORS, outcomes: OUTCOME_OPERATORS };

/**
 * What typed words say about a fact the world has, such as "Approval is at
 * least 5". Null when they name none.
 */
export function readTypedUse<O extends FactOperator>(
  facts: readonly StoryFact[],
  words: string,
  part: "conditions" | "outcomes",
  operators: OperatorsByType<O>,
): FactUse<O> | null {
  const reading = readPhrase(
    new Map(facts.map((fact) => [factNameKey(fact.name), fact])),
    words,
    part === "conditions" ? "condition" : "outcome",
  );
  if (!reading) return null;
  const operator = operators[reading.fact.type].find(
    (known) => known === reading.operator,
  );
  return operator
    ? { fact: reading.fact, operator, value: reading.value }
    : null;
}

export const FACT_TYPES: readonly StoryFactType[] = [
  "BOOLEAN",
  "NUMBER",
  "TEXT",
];

export const FACT_TYPE_LABELS: Record<StoryFactType, string> = {
  BOOLEAN: "Yes or no",
  NUMBER: "Number",
  TEXT: "Text",
};

export function factNamed(
  facts: readonly StoryFact[],
  name: string,
): StoryFact | undefined {
  const key = factNameKey(name);
  return facts.find((fact) => factNameKey(fact.name) === key);
}

/** A quest or conversation, and each part of it that uses facts. */
interface FactUser extends Omit<StoryFactPlace, "part"> {
  parts: {
    id: string;
    text: string;
    conditions: readonly StoryCondition[];
    outcomes: readonly StoryOutcome[];
  }[];
}

/**
 * A quest's cards and paths. What a conversation's ending checks and changes
 * is part of its conversation.
 */
export function questUser(quest: Quest): FactUser {
  const { id, name, slug, nodes, paths } = quest;
  return {
    kind: "quest",
    id,
    name,
    slug,
    parts: [
      ...nodes.map((node) => ({
        id: node.id,
        text: node.title,
        conditions: [],
        outcomes: node.outcomes,
      })),
      ...paths.flatMap(({ id, label, endingLineId, conditions, outcomes }) =>
        id === null || endingLineId !== null
          ? []
          : [{ id, text: label, conditions, outcomes }],
      ),
    ],
  };
}

export function conversationUser(
  conversation: Pick<Conversation, "id" | "name" | "slug" | "lines">,
): FactUser {
  const { id, name, slug, lines } = conversation;
  return { kind: "conversation", id, name, slug, parts: lines };
}

/**
 * The world's facts with the uses in one quest or conversation taken from it
 * as it is now, which the loaded facts don't have yet.
 */
export function withCurrentUses(
  facts: readonly StoryFact[],
  { parts, ...record }: FactUser,
): StoryFact[] {
  const current = new Map<string, StoryFact>(
    facts.map((fact) => [
      fact.id,
      {
        ...fact,
        checkedBy: fact.checkedBy.filter((use) => use.id !== record.id),
        changedBy: fact.changedBy.filter((use) => use.id !== record.id),
      },
    ]),
  );
  for (const { id, text, conditions, outcomes } of parts) {
    const part = { ...record, part: { id, text } };
    for (const { fact, operator, value } of conditions) {
      current.get(fact.id)?.checkedBy.push({ ...part, operator, value });
    }
    for (const { fact, operator, value } of outcomes) {
      current.get(fact.id)?.changedBy.push({ ...part, operator, value });
    }
  }
  return [...current.values()];
}

/** Facts that something outside the given quests and conversations changes. */
export function changedElsewhere(
  facts: readonly StoryFact[],
  ids: readonly string[],
): string[] {
  return facts
    .filter((fact) => fact.changedBy.some((use) => !ids.includes(use.id)))
    .map((fact) => fact.id);
}
