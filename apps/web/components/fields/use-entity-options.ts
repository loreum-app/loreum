"use client";

import { useEffect, useState } from "react";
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
  /** "characters", "locations", "organizations", or the item's type slug. */
  typeSlug: string;
  href: string;
}

const BUILT_IN_SLUG: Record<string, string> = {
  CHARACTER: "characters",
  LOCATION: "locations",
  ORGANIZATION: "organizations",
};

/**
 * The project's entities as options for entity_ref fields, loaded only when
 * the schema has such a field. `entities` is null while loading or when there
 * is nothing to load.
 */
export function useEntityOptions(
  projectSlug: string,
  schema: FieldDefinition[],
): { entities: EntityOption[] | null; error: string | null } {
  const needed = schema.some((f) => f.type === "entity_ref");
  const [entities, setEntities] = useState<EntityOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!needed) return;
    let stale = false;
    api<Entity[]>(`/projects/${projectSlug}/entities`)
      .then((rows) => {
        if (stale) return;
        setEntities(
          rows.map((e) => {
            const itemTypeSlug = e.item?.itemType?.slug ?? null;
            return {
              id: e.id,
              name: e.name,
              kind: entityTypeLabel(e),
              typeSlug: BUILT_IN_SLUG[e.type] ?? itemTypeSlug ?? "items",
              href: entityPath(projectSlug, e.type, itemTypeSlug, e.slug),
            };
          }),
        );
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

  return { entities: needed ? entities : null, error };
}
