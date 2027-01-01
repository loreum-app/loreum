"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  WORK_FORMAT_RULES,
  type Conversation,
  type ConversationSummary,
  type EntityListItem,
  type QuestEntityRef,
  type QuestNode,
  type StoryFact,
  type TimelineEvent,
  type WorkFormat,
} from "@loreum/types";
import { api } from "@/lib/api";
import { failureMessage, listConversations, listStoryFacts } from "./api";
import type { QuestLookups } from "./changes";
import { charactersFirst, isCharacter, peopleTypeName } from "./people";

type ConversationRef = NonNullable<QuestNode["conversation"]>;

/** A choice for a Combobox. */
export interface Choice {
  value: string;
  label: string;
  sublabel?: string;
}

/** GET /storyboard, as far as the quest panel reads it. */
interface StoryboardOverview {
  works: {
    title: string;
    slug: string;
    format: WorkFormat;
    chapters: { id: string; title: string }[];
  }[];
}

interface Loaded {
  entities: EntityListItem[];
  events: TimelineEvent[];
  conversations: ConversationRef[];
  facts: StoryFact[] | null;
  /** Null until they load. */
  works: StoryboardOverview["works"] | null;
}

const NOTHING: Loaded = {
  entities: [],
  events: [],
  conversations: [],
  facts: null,
  works: null,
};

/** The world's records that an author can link a quest to. */
export interface QuestChoices {
  places: Choice[];
  /** Who can appear on a card. */
  characters: Choice[];
  /** Who can give a quest: the characters, and organizations. */
  givers: Choice[];
  events: TimelineEvent[];
  parts: Choice[];
  /** How many works the world has; null until they load. */
  workCount: number | null;
  conversations: ConversationRef[];
  /** Null until they load. */
  facts: StoryFact[] | null;
  lookups: QuestLookups;
  /** Why a list is empty, when one couldn't load. */
  error: string | null;
  retry: () => void;
  /** Adds a conversation that was just created. */
  addConversation: (conversation: Conversation) => void;
  /** Adds a story fact that was just created. */
  addFact: (fact: StoryFact) => void;
}

const entityRef = (entity: EntityListItem): QuestEntityRef => ({
  id: entity.id,
  name: entity.name,
  slug: entity.slug,
  imageUrl: entity.imageUrl,
  imageCrop: entity.imageCrop,
});

const conversationRef = ({
  id,
  name,
  slug,
  speakers,
  lineCount,
}: ConversationSummary): ConversationRef => ({
  id,
  name,
  slug,
  speakers,
  // For one with lines, the quest says once its card is saved.
  takesOutcomes: lineCount === 0,
  openLineId: null,
});

const choicesOf = (
  entities: EntityListItem[],
  ...types: EntityListItem["type"][]
): Choice[] =>
  entities
    .filter((entity) => types.includes(entity.type))
    .map(({ id, name }) => ({ value: id, label: name }));

const peopleChoices = (entities: EntityListItem[]): Choice[] =>
  charactersFirst(entities).map((entity) => ({
    value: entity.id,
    label: entity.name,
    sublabel: peopleTypeName(entity),
  }));

/**
 * Loads what the quest panel's pickers offer. The quest shows and can be
 * edited without them, so one that fails leaves the others in place.
 */
export function useQuestChoices(projectSlug: string): QuestChoices {
  const [loaded, setLoaded] = useState<Loaded>(NOTHING);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    const base = `/projects/${projectSlug}`;
    void Promise.allSettled([
      api<EntityListItem[]>(`${base}/entities`),
      api<TimelineEvent[]>(`${base}/timeline`),
      listConversations(projectSlug),
      listStoryFacts(projectSlug),
      api<StoryboardOverview>(`${base}/storyboard`),
    ]).then((results) => {
      if (!current) return;
      const [entities, events, conversations, facts, storyboard] = results;
      const value = <T>(result: PromiseSettledResult<T>, otherwise: T): T =>
        result.status === "fulfilled" ? result.value : otherwise;
      setLoaded({
        entities: value(entities, []),
        events: value(events, []),
        conversations: value(conversations, []).map(conversationRef),
        facts: value<StoryFact[] | null>(facts, null),
        works:
          storyboard.status === "fulfilled" ? storyboard.value.works : null,
      });
      const failed = results.find((result) => result.status === "rejected");
      setError(
        failed
          ? failureMessage(failed.reason, "load everything to link")
          : null,
      );
    });
    return () => {
      current = false;
    };
  }, [projectSlug, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  const addConversation = useCallback(
    (conversation: Conversation) =>
      setLoaded((now) => ({
        ...now,
        conversations: [...now.conversations, conversationRef(conversation)],
      })),
    [],
  );

  const addFact = useCallback(
    (fact: StoryFact) =>
      setLoaded((now) => ({ ...now, facts: [...(now.facts ?? []), fact] })),
    [],
  );

  return useMemo(() => {
    const { entities, events, conversations, facts } = loaded;
    const works = loaded.works ?? [];
    const factsById = new Map(facts?.map((fact) => [fact.id, fact]));
    return {
      places: choicesOf(entities, "LOCATION"),
      characters: peopleChoices(entities.filter(isCharacter)),
      givers: peopleChoices(
        entities.filter((e) => isCharacter(e) || e.type === "ORGANIZATION"),
      ),
      events,
      parts: works.flatMap((work) =>
        work.chapters.map((chapter) => ({
          value: chapter.id,
          label: chapter.title,
          sublabel: `${WORK_FORMAT_RULES[work.format]?.part ?? "Part"} in ${work.title}`,
        })),
      ),
      workCount: loaded.works?.length ?? null,
      conversations,
      facts,
      lookups: {
        entities: new Map(entities.map((e) => [e.id, entityRef(e)])),
        events: new Map(events.map((e) => [e.id, { id: e.id, name: e.name }])),
        conversations: new Map(conversations.map((c) => [c.id, c])),
        factOf: (id) => factsById.get(id) ?? null,
        parts: new Map(
          works.flatMap((work) =>
            work.chapters.map((chapter) => [
              chapter.id,
              {
                chapterId: chapter.id,
                title: chapter.title,
                workTitle: work.title,
                workSlug: work.slug,
              },
            ]),
          ),
        ),
      },
      error,
      retry,
      addConversation,
      addFact,
    };
  }, [loaded, error, retry, addConversation, addFact]);
}
