import type { EntityType, GalaxyEntity } from "@loreum/types";
import { activeDegree, type GalaxyModel } from "./model";

export interface GalaxyFilters {
  query: string;
  /** Empty means every type. */
  types: EntityType[];
  /** An entity matches when it has any of these tags. */
  tags: string[];
  connectedNow: boolean;
}

export const EMPTY_FILTERS: GalaxyFilters = {
  query: "",
  types: [],
  tags: [],
  connectedNow: false,
};

export type GalaxySort = "connections" | "name" | "first";

function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function matchesQuery(entity: GalaxyEntity, needle: string): boolean {
  return (
    normalizeText(entity.name).includes(needle) ||
    entity.otherNames.some((name) => normalizeText(name).includes(needle))
  );
}

function matchesNormalized(
  model: GalaxyModel,
  entity: GalaxyEntity,
  filters: GalaxyFilters,
  needle: string,
  at: number,
): boolean {
  if (needle && !matchesQuery(entity, needle)) return false;
  if (filters.types.length > 0 && !filters.types.includes(entity.type)) {
    return false;
  }
  if (
    filters.tags.length > 0 &&
    !entity.tags.some((tag) => filters.tags.includes(tag))
  ) {
    return false;
  }
  if (filters.connectedNow && activeDegree(model, entity.id, at) === 0) {
    return false;
  }
  return true;
}

export function matchesFilters(
  model: GalaxyModel,
  entity: GalaxyEntity,
  filters: GalaxyFilters,
  at: number,
): boolean {
  return matchesNormalized(
    model,
    entity,
    filters,
    normalizeText(filters.query.trim()),
    at,
  );
}

/** One per query, type, and tag, plus one for connected now. */
export function filterCount(filters: GalaxyFilters): number {
  return (
    (filters.query.trim() ? 1 : 0) +
    filters.types.length +
    filters.tags.length +
    (filters.connectedNow ? 1 : 0)
  );
}

export function filtersActive(filters: GalaxyFilters): boolean {
  return filterCount(filters) > 0;
}

function byName(a: GalaxyEntity, b: GalaxyEntity): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/**
 * Most relationships first, then by name. The browser's "connections" sort and
 * the scene's most-connected cut both use it so they always agree.
 */
export function byConnections(
  model: GalaxyModel,
): (a: GalaxyEntity, b: GalaxyEntity) => number {
  return (a, b) =>
    model.degree.get(b.id)! - model.degree.get(a.id)! || byName(a, b);
}

/** Entities that pass the filters, in the chosen order. */
export function browseEntities(
  model: GalaxyModel,
  filters: GalaxyFilters,
  sort: GalaxySort,
  at: number,
): GalaxyEntity[] {
  const needle = normalizeText(filters.query.trim());
  const matches = model.payload.entities.filter((entity) =>
    matchesNormalized(model, entity, filters, needle, at),
  );
  switch (sort) {
    case "name":
      return matches.sort(byName);
    case "connections":
      return matches.sort(byConnections(model));
    case "first":
      return matches.sort((a, b) => {
        const first = model.firstAppearance.get(a.id) ?? Infinity;
        const other = model.firstAppearance.get(b.id) ?? Infinity;
        if (first === other) return byName(a, b);
        return first < other ? -1 : 1;
      });
  }
}

export function typeCounts(model: GalaxyModel): Record<EntityType, number> {
  const counts: Record<EntityType, number> = {
    CHARACTER: 0,
    LOCATION: 0,
    ORGANIZATION: 0,
    ITEM: 0,
  };
  for (const entity of model.payload.entities) counts[entity.type] += 1;
  return counts;
}

export function allTags(model: GalaxyModel): string[] {
  const tags = new Set<string>();
  for (const entity of model.payload.entities) {
    for (const tag of entity.tags) tags.add(tag);
  }
  return [...tags].sort((a, b) => a.localeCompare(b));
}
