import { BadRequestException } from "@nestjs/common";
import { QUEST_LIMITS } from "@loreum/types";

/** Two phrases are the same condition when their keys are equal. */
export function phraseKey(phrase: string): string {
  return phrase.trim().toLowerCase();
}

/**
 * Condition phrases as stored: trimmed, without empty ones, and without
 * repeats of a phrase already in the list, ignoring case.
 */
export function storedPhrases(phrases: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const phrase of phrases) {
    const key = phraseKey(phrase);
    if (key && !byKey.has(key)) byKey.set(key, phrase.trim());
  }
  const stored = [...byKey.values()];
  if (stored.length > QUEST_LIMITS.phrases) {
    throw new BadRequestException(
      `A list of conditions holds at most ${QUEST_LIMITS.phrases} phrases.`,
    );
  }
  if (stored.some((phrase) => phrase.length > QUEST_LIMITS.phraseLength)) {
    throw new BadRequestException(
      `A condition is at most ${QUEST_LIMITS.phraseLength} characters.`,
    );
  }
  return stored;
}
