import type {
  QuestEntityRef,
  StoryCondition,
  StoryOutcome,
} from "@loreum/types";
import { omit } from "../common/utils/omit";
import type { Tx } from "../audit/record-snapshot";
import { factUsesSelect, usesView } from "../story-facts/fact-uses";
import { inReadingOrder, openLineIn, takesOutcomes } from "./line-rules";
import { entityRef, entityRefSelect } from "./linked-records";

/** An ending as the cards that use its conversation show it. */
export interface ConversationEnding {
  id: string;
  text: string;
  conditions: StoryCondition[];
  outcomes: StoryOutcome[];
  onlyIf: string[];
  makesTrue: string[];
}

/** Where a conversation can lead a quest. */
export interface ConversationPaths {
  /** In the order they are read. */
  endings: ConversationEnding[];
  /** See QuestNode in @loreum/types. */
  takesOutcomes: boolean;
  openLineId: string | null;
}

export interface ConversationOutline {
  lineCount: number;
  /** Who speaks, each once, by their first line. */
  speakers: QuestEntityRef[];
  /** Null unless asked for. */
  paths: ConversationPaths | null;
}

/** Who speaks in lines given in reading order, each once, by first line. */
export function speakersOf(
  lines: readonly { speaker: Parameters<typeof entityRef>[0] }[],
): QuestEntityRef[] {
  const speakers = new Map<string, QuestEntityRef>();
  for (const { speaker } of lines) {
    if (speaker && !speakers.has(speaker.id)) {
      speakers.set(speaker.id, entityRef(speaker));
    }
  }
  return [...speakers.values()];
}

/**
 * What lists and flowcharts show of conversations, by conversation id. The
 * texts of lines are not loaded, apart from those of the endings with `paths`.
 * Where a line comes in the conversation depends on every line above it, so
 * the tree is loaded too, without texts: with `paths` for every conversation,
 * and otherwise for those with several speakers to put in order.
 */
export async function conversationOutlines(
  db: Tx,
  projectId: string,
  conversationIds: readonly string[],
  { paths: withPaths = false }: { paths?: boolean } = {},
): Promise<Map<string, ConversationOutline>> {
  const ids = [...new Set(conversationIds)];
  if (!ids.length) return new Map();
  const ofThese = { conversationId: { in: ids } };
  const [counts, endings] = await Promise.all([
    db.conversationLine.groupBy({
      by: ["conversationId", "speakerId"],
      where: ofThese,
      _count: { _all: true },
    }),
    withPaths
      ? db.conversationLine.findMany({
          where: { ...ofThese, kind: "ENDING" },
          select: {
            id: true,
            conversationId: true,
            text: true,
            factUses: factUsesSelect,
          },
        })
      : [],
  ]);
  const speakerIdsOf = (id: string) =>
    counts.flatMap((row) =>
      row.conversationId === id && row.speakerId !== null
        ? [row.speakerId]
        : [],
    );
  const endingsOf = (id: string) =>
    endings.filter((ending) => ending.conversationId === id);

  const [people, lines] = await Promise.all([
    db.entity.findMany({
      where: { projectId, id: { in: ids.flatMap(speakerIdsOf) } },
      select: entityRefSelect,
    }),
    db.conversationLine.findMany({
      where: {
        conversationId: {
          in: ids.filter((id) => withPaths || speakerIdsOf(id).length > 1),
        },
      },
      select: {
        id: true,
        conversationId: true,
        parentId: true,
        sortOrder: true,
        kind: true,
        speakerId: true,
      },
    }),
  ]);
  const personById = new Map(people.map((person) => [person.id, person]));

  return new Map(
    ids.map((id) => {
      const inOrder = inReadingOrder(
        lines.filter((line) => line.conversationId === id),
      );
      const spoken = inOrder.flatMap(({ speakerId }) => speakerId ?? []);
      const speakerIds = spoken.length ? spoken : speakerIdsOf(id);
      const place = new Map(inOrder.map((line, index) => [line.id, index]));
      return [
        id,
        {
          lineCount: counts
            .filter((row) => row.conversationId === id)
            .reduce((total, row) => total + row._count._all, 0),
          speakers: speakersOf(
            speakerIds.map((speakerId) => ({
              speaker: personById.get(speakerId) ?? null,
            })),
          ),
          paths: withPaths
            ? {
                endings: endingsOf(id)
                  .sort(
                    (a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0),
                  )
                  .map(({ factUses, ...ending }) => ({
                    ...omit(ending, "conversationId"),
                    ...usesView(factUses),
                  })),
                takesOutcomes: takesOutcomes(inOrder),
                openLineId: openLineIn(inOrder),
              }
            : null,
        },
      ];
    }),
  );
}
