"use client";

import { useCallback, useEffect, useState } from "react";
import {
  QUEST_REF_TARGET,
  type EntityListItem,
  type FieldDefinition,
  type PlayerQuest,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { entityPath } from "@/lib/references";
import { entityTypeLabel } from "@/lib/entity-label";

/** An entity or quest an entity_ref field can point at. */
export interface EntityOption {
  id: string;
  name: string;
  /** "Character", the custom type's name for items, or "Quest". */
  kind: string;
  /**
   * What an entity_ref field's entityTypeId is matched against: the built-in
   * type for characters, locations, and organizations, the custom type's id
   * for typed items, null for untyped items, and QUEST_REF_TARGET for quests.
   */
  entityTypeId: string | null;
  href: string;
}

/** An entity from the API as a picker option. */
export function toEntityOption(
  projectSlug: string,
  e: EntityListItem,
): EntityOption {
  const itemType = e.item?.itemType ?? null;
  return {
    id: e.id,
    name: e.name,
    kind: entityTypeLabel(e),
    entityTypeId: e.type === "ITEM" ? (itemType?.id ?? null) : e.type,
    href: entityPath(projectSlug, e.type, itemType?.slug ?? null, e.slug),
  };
}

/**
 * The world's quests as picker options, those shown to players for a player.
 * Null when it has no quests: the server answers 404 while they are off.
 */
export async function loadQuestOptions(
  projectSlug: string,
): Promise<EntityOption[] | null> {
  try {
    const quests = await api<PlayerQuest[]>(`/projects/${projectSlug}/quests`);
    return quests.map((quest) => ({
      id: quest.id,
      name: quest.name,
      kind: "Quest",
      entityTypeId: QUEST_REF_TARGET,
      href: `/projects/${projectSlug}/quests/${quest.slug}`,
    }));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/**
 * The project's entities and quests as options for entity_ref fields and
 * table link columns. Each is loaded only when the schema refers to it.
 * `entities` is null while loading or when there is nothing to load.
 */
export function useEntityOptions(
  projectSlug: string,
  schema: FieldDefinition[],
): {
  entities: EntityOption[] | null;
  error: string | null;
  /** Adds an entity created from a picker, so it can be selected at once. */
  add: (entity: EntityListItem) => void;
} {
  const links = schema
    .flatMap((f) => [f, ...(f.columns ?? [])])
    .filter((link) => link.type === "entity_ref");
  const needsQuests = links.some((l) => l.entityTypeId === QUEST_REF_TARGET);
  const needsEntities = links.some((l) => l.entityTypeId !== QUEST_REF_TARGET);
  const needed = needsQuests || needsEntities;
  const [entities, setEntities] = useState<EntityOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!needed) return;
    let stale = false;
    Promise.all([
      needsEntities
        ? api<EntityListItem[]>(`/projects/${projectSlug}/entities`)
        : ([] as EntityListItem[]),
      needsQuests ? loadQuestOptions(projectSlug) : null,
    ])
      .then(([rows, quests]) => {
        if (stale) return;
        setEntities([
          ...rows.map((e) => toEntityOption(projectSlug, e)),
          ...(quests ?? []),
        ]);
        setError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Couldn't load the records to link to",
        );
      });
    return () => {
      stale = true;
    };
  }, [projectSlug, needed, needsEntities, needsQuests]);

  const add = useCallback(
    (entity: EntityListItem) =>
      setEntities((prev) => [
        ...(prev ?? []),
        toEntityOption(projectSlug, entity),
      ]),
    [projectSlug],
  );

  return { entities: needed ? entities : null, error, add };
}

/**
 * The entities an entity_ref field offers: those of its target type, matched
 * by id so renaming a custom type keeps the filter, or every entity when the
 * field has no target or its custom type no longer exists. Only a field that
 * refers to quests offers quests.
 */
export function referenceCandidates(
  field: Pick<FieldDefinition, "entityTypeId">,
  entities: EntityOption[],
  targetExists: boolean,
): EntityOption[] {
  if (!field.entityTypeId || !targetExists) {
    return entities.filter((e) => e.entityTypeId !== QUEST_REF_TARGET);
  }
  return entities.filter((e) => e.entityTypeId === field.entityTypeId);
}
