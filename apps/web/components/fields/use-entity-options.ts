"use client";

import { useCallback, useEffect, useState } from "react";
import type { Entity, FieldDefinition } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { entityPath } from "@/lib/references";
import { entityTypeLabel } from "@/lib/entity-label";

/** An entity an entity_ref field can point at. */
export interface EntityOption {
  id: string;
  name: string;
  /** "Character", or the custom type's name for items. */
  kind: string;
  /**
   * What an entity_ref field's entityTypeId is matched against: the built-in
   * type for characters, locations, and organizations, the custom type's id
   * for typed items, and null for untyped items.
   */
  entityTypeId: string | null;
  href: string;
}

/** An entity from the API as a picker option. */
export function toEntityOption(projectSlug: string, e: Entity): EntityOption {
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
 * The project's entities as options for entity_ref fields and table link
 * columns, loaded only when the schema has one. `entities` is null while loading or when there
 * is nothing to load.
 */
export function useEntityOptions(
  projectSlug: string,
  schema: FieldDefinition[],
): {
  entities: EntityOption[] | null;
  error: string | null;
  /** Adds an entity created from a picker, so it can be selected at once. */
  add: (entity: Entity) => void;
} {
  const needed = schema.some(
    (f) =>
      f.type === "entity_ref" ||
      (f.columns ?? []).some((c) => c.type === "entity_ref"),
  );
  const [entities, setEntities] = useState<EntityOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!needed) return;
    let stale = false;
    api<Entity[]>(`/projects/${projectSlug}/entities`)
      .then((rows) => {
        if (stale) return;
        setEntities(rows.map((e) => toEntityOption(projectSlug, e)));
        setError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Couldn't load entities to link to",
        );
      });
    return () => {
      stale = true;
    };
  }, [projectSlug, needed]);

  const add = useCallback(
    (entity: Entity) =>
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
 * field has no target or its custom type no longer exists.
 */
export function referenceCandidates(
  field: Pick<FieldDefinition, "entityTypeId">,
  entities: EntityOption[],
  targetExists: boolean,
): EntityOption[] {
  if (!field.entityTypeId || !targetExists) return entities;
  return entities.filter((e) => e.entityTypeId === field.entityTypeId);
}
