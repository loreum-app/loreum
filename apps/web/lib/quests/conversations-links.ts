import type { Quest, QuestNode } from "@loreum/types";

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
