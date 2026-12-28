import type {
  QuestEntityRef,
  StoryCondition,
  StoryOutcome,
} from "@loreum/types";
import { omit } from "../common/utils/omit";
import type { Tx } from "../audit/record-snapshot";
import { factUsesSelect, usesView } from "../story-facts/fact-uses";
import { inReadingOrder } from "./line-rules";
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

export interface ConversationOutline {
  lineCount: number;
  /** Who speaks, each once, by their first line. */
  speakers: QuestEntityRef[];
  /** In the order they are read; empty unless asked for. */
  endings: ConversationEnding[];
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
 * texts of lines are not loaded, apart from those of the endings with
 * `endings`. Where a line comes in the conversation depends on every line
 * above it, so the tree is loaded too, without texts, for the conversations
 * where there is an order to find: those with several speakers or endings.
 */
export async function conversationOutlines(
  db: Tx,
  projectId: string,
  conversationIds: readonly string[],
  { endings: withEndings = false }: { endings?: boolean } = {},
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
    withEndings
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
          in: ids.filter(
            (id) => speakerIdsOf(id).length > 1 || endingsOf(id).length > 1,
          ),
        },
      },
      select: {
        id: true,
        conversationId: true,
        parentId: true,
        sortOrder: true,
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
          endings: endingsOf(id)
            .sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0))
            .map(({ factUses, ...ending }) => ({
              ...omit(ending, "conversationId"),
              ...usesView(factUses),
            })),
        },
      ];
    }),
  );
}
