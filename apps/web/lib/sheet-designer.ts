import type { BuiltInEntityType } from "@loreum/types";

/** The route segment of a built-in type's pages, as in /entities/characters. */
const BUILT_IN_ROUTES: Record<BuiltInEntityType, string> = {
  CHARACTER: "characters",
  LOCATION: "locations",
  ORGANIZATION: "organizations",
};

export function entityTypeRoute(entityType: BuiltInEntityType): string {
  return BUILT_IN_ROUTES[entityType];
}

/** The built-in type a designer route segment names, or null for a custom type's slug. */
export function builtInTypeOfRoute(segment: string): BuiltInEntityType | null {
  const found = Object.entries(BUILT_IN_ROUTES).find(([, s]) => s === segment);
  return found ? (found[0] as BuiltInEntityType) : null;
}

/**
 * The designer page of a type's fields and sheet: "characters",
 * "locations", "organizations", or a custom type's slug. It is outside
 * /entities so that no record or type slug, such as a character named
 * "Design", can collide with it.
 */
export function designerPath(projectSlug: string, typeSegment: string): string {
  return `/projects/${encodeURIComponent(projectSlug)}/fields/${encodeURIComponent(typeSegment)}`;
}
