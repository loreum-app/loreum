/** The types match packages/references/src/story-facts.ts, which reads them. */
export type StoryFactType = "BOOLEAN" | "NUMBER" | "TEXT";
export type StoryFactValue = boolean | number | string;

export type StoryConditionOperator =
  "EQUALS" | "NOT_EQUALS" | "AT_LEAST" | "AT_MOST" | "MORE_THAN" | "LESS_THAN";
export type StoryOutcomeOperator = "SET" | "ADD" | "SUBTRACT";

/** A fact as the conditions and outcomes that use it show it. */
export interface StoryFactRef {
  id: string;
  name: string;
  type: StoryFactType;
  /** The value when the story starts. */
  startValue: StoryFactValue;
}

/** What has to hold for a path to open or a line to be said. */
export interface StoryCondition {
  fact: StoryFactRef;
  operator: StoryConditionOperator;
  value: StoryFactValue;
}

/** What a card, path, or line changes. */
export interface StoryOutcome {
  fact: StoryFactRef;
  operator: StoryOutcomeOperator;
  value: StoryFactValue;
}

export interface StoryConditionInput {
  factId: string;
  operator: StoryConditionOperator;
  value: StoryFactValue;
}

export interface StoryOutcomeInput {
  factId: string;
  operator: StoryOutcomeOperator;
  value: StoryFactValue;
}

/** The card, path, or line that uses a fact, and the record it is in. */
export interface StoryFactPlace {
  kind: "quest" | "conversation";
  id: string;
  name: string;
  slug: string;
  /** The card or path, or the line, that uses it, and its text. */
  part: { id: string; text: string };
}

export interface StoryFactConditionUse extends StoryFactPlace {
  operator: StoryConditionOperator;
  value: StoryFactValue;
}

export interface StoryFactOutcomeUse extends StoryFactPlace {
  operator: StoryOutcomeOperator;
  value: StoryFactValue;
}

export interface StoryFact extends StoryFactRef {
  /** For authors only, like the whole fact. */
  description: string | null;
  /** Every place that checks it, and every place that changes it. */
  checkedBy: StoryFactConditionUse[];
  changedBy: StoryFactOutcomeUse[];
  updatedAt: string;
}

export interface CreateStoryFactRequest {
  /** Unique in the world, ignoring case. */
  name: string;
  /** BOOLEAN when left out. A fact keeps its type. */
  type?: StoryFactType;
  description?: string | null;
  /** No, 0, or no text when left out. */
  startValue?: StoryFactValue;
}

export interface UpdateStoryFactRequest {
  name?: string;
  description?: string | null;
  startValue?: StoryFactValue;
}

export interface MergeStoryFactRequest {
  /** The fact that is kept. It takes over every use of the other. */
  intoFactId: string;
}

export type StoryProblemKind =
  | "unreachable"
  | "never-true"
  | "dead-end"
  | "stuck"
  | "loop"
  | "never-changed"
  | "never-checked";

/** A problem the story checker found, and the place to fix it. */
export interface StoryProblem {
  kind: StoryProblemKind;
  /** False for something that is a problem only in some stories or games. */
  certain: boolean;
  /** The problem in a sentence or two. */
  message: string;
  place:
    | {
        kind: "quest";
        id: string;
        name: string;
        slug: string;
        /** The card to open, and the path when the problem is in one. */
        nodeId: string;
        pathId: string | null;
      }
    | {
        kind: "conversation";
        id: string;
        name: string;
        slug: string;
        /** Null when the problem is the whole conversation. */
        lineId: string | null;
      }
    | { kind: "fact"; id: string; name: string };
}

export interface StoryCheckResult {
  /** Problems that are certain come first. */
  problems: StoryProblem[];
  questCount: number;
  conversationCount: number;
  /**
   * Why the list may lack problems, or null when everything was checked:
   * "story" when the story is too large to check in full, "problems" when
   * there are more problems than the list holds.
   */
  cutShort: "story" | "problems" | null;
}
