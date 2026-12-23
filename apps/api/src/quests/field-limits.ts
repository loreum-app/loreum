/** The longest text, in characters, of the short fields of quests and conversations. */
export const QUEST_FIELD_LIMITS = {
  /** A quest's or a conversation's name, a card's title, and an option's label. */
  name: 200,
  reward: 500,
  recommendedLevel: 100,
  direction: 200,
  difficulty: 50,
} as const;

/** Positions on the flowchart and among siblings, well within a 32-bit column. */
export const QUEST_POSITION_LIMIT = 1_000_000;
