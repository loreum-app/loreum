import {
  QUEST_LIMITS,
  type Quest,
  type QuestPhrase,
  type QuestPhraseUse,
} from "@loreum/types";

/** Two phrases are the same when these are equal. */
export function normalizePhrase(text: string): string {
  return text.trim().toLowerCase();
}

export function findPhrase(
  phrases: QuestPhrase[],
  text: string,
): QuestPhrase | undefined {
  const wanted = normalizePhrase(text);
  return phrases.find((phrase) => normalizePhrase(phrase.text) === wanted);
}

/**
 * The world's phrases with one quest's own uses taken from the quest as it
 * is now, so a phrase typed on one card is suggested on the next without
 * loading the list again. A conversation card's conditions are part of its
 * conversation, which the world's list already covers.
 */
export function withQuestPhrases(
  world: QuestPhrase[],
  quest: Quest,
): QuestPhrase[] {
  const elsewhere = (use: QuestPhraseUse) =>
    !(use.kind === "quest" && use.id === quest.id);
  const phrases = new Map<string, QuestPhrase>(
    world.map((phrase) => [
      normalizePhrase(phrase.text),
      {
        text: phrase.text,
        madeTrueBy: phrase.madeTrueBy.filter(elsewhere),
        neededBy: phrase.neededBy.filter(elsewhere),
      },
    ]),
  );
  const add = (
    texts: string[],
    list: "madeTrueBy" | "neededBy",
    part: QuestPhraseUse["part"],
  ) => {
    for (const text of texts) {
      const key = normalizePhrase(text);
      const phrase = phrases.get(key) ?? {
        text: text.trim(),
        madeTrueBy: [],
        neededBy: [],
      };
      phrase[list].push({
        kind: "quest",
        id: quest.id,
        name: quest.name,
        slug: quest.slug,
        part,
      });
      phrases.set(key, phrase);
    }
  };
  for (const node of quest.nodes) {
    add(node.makesTrue, "madeTrueBy", { id: node.id, text: node.title });
  }
  for (const path of quest.paths) {
    if (path.endingLineId !== null || path.id === null) continue;
    const part = { id: path.id, text: path.label };
    add(path.makesTrue, "madeTrueBy", part);
    add(path.onlyIf, "neededBy", part);
  }
  return [...phrases.values()].filter(
    (phrase) => phrase.madeTrueBy.length > 0 || phrase.neededBy.length > 0,
  );
}

/** The list with a phrase added, or the same list when it can't be added. */
export function addPhrase(list: string[], text: string): string[] {
  const phrase = text.trim();
  if (
    phrase === "" ||
    list.length >= QUEST_LIMITS.phrases ||
    list.some((other) => normalizePhrase(other) === normalizePhrase(phrase))
  ) {
    return list;
  }
  return [...list, phrase];
}
