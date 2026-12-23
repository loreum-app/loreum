import { phraseKey } from "@loreum/references";
import type {
  Conversation,
  Quest,
  QuestNode,
  QuestPhrase,
  QuestPhraseUse,
} from "@loreum/types";

/* What a conversation shares with the world's quests: endings and phrases. */

/** Where one ending leads in one quest. */
export interface EndingDestination {
  quest: { name: string; slug: string };
  /** The conversation's card, since a quest can use it more than once. */
  cardId: string;
  /** Null while the quest doesn't connect the ending. */
  node: Pick<QuestNode, "id" | "kind" | "title"> | null;
}

/**
 * What follows an ending on every card that uses the conversation. An ending
 * the quest doesn't list, such as one just written, isn't connected.
 */
export function endingDestinations(
  quests: readonly Quest[],
  conversationId: string,
  endingLineId: string,
): EndingDestination[] {
  return quests.flatMap((quest) =>
    quest.nodes
      .filter((node) => node.conversation?.id === conversationId)
      .map((card) => {
        const path = quest.paths.find(
          (p) => p.fromNodeId === card.id && p.endingLineId === endingLineId,
        );
        const node = quest.nodes.find((n) => n.id === path?.toNodeId);
        return {
          quest: { name: quest.name, slug: quest.slug },
          cardId: card.id,
          node: node
            ? { id: node.id, kind: node.kind, title: node.title }
            : null,
        };
      }),
  );
}

/**
 * The world's phrases with this conversation's part taken from its lines as
 * they are now, which the loaded phrases don't have yet.
 */
export function currentPhrases(
  loaded: readonly QuestPhrase[],
  conversation: Pick<Conversation, "id" | "name" | "slug" | "lines">,
): QuestPhrase[] {
  const phrases = new Map<string, QuestPhrase>();
  const phraseFor = (text: string): QuestPhrase => {
    const key = phraseKey(text);
    const known = phrases.get(key);
    if (known) return known;
    const added: QuestPhrase = { text, madeTrueBy: [], neededBy: [] };
    phrases.set(key, added);
    return added;
  };
  const elsewhere = (use: QuestPhraseUse) => use.id !== conversation.id;
  for (const { text, madeTrueBy, neededBy } of loaded) {
    const phrase = phraseFor(text);
    phrase.madeTrueBy.push(...madeTrueBy.filter(elsewhere));
    phrase.neededBy.push(...neededBy.filter(elsewhere));
  }
  for (const line of conversation.lines) {
    const use: QuestPhraseUse = {
      kind: "conversation",
      id: conversation.id,
      name: conversation.name,
      slug: conversation.slug,
      part: { id: line.id, text: line.text },
    };
    for (const text of line.makesTrue) phraseFor(text).madeTrueBy.push(use);
    for (const text of line.onlyIf) phraseFor(text).neededBy.push(use);
  }
  return [...phrases.values()].filter(
    (phrase) => phrase.madeTrueBy.length > 0 || phrase.neededBy.length > 0,
  );
}

export function phraseNamed(
  phrases: readonly QuestPhrase[],
  text: string,
): QuestPhrase | undefined {
  const key = phraseKey(text);
  return phrases.find((phrase) => phraseKey(phrase.text) === key);
}

/** Phrases that something outside the given quests and conversations makes true. */
export function madeTrueElsewhere(
  phrases: readonly QuestPhrase[],
  ids: readonly string[],
): string[] {
  return phrases
    .filter((phrase) => phrase.madeTrueBy.some((use) => !ids.includes(use.id)))
    .map((phrase) => phrase.text);
}
