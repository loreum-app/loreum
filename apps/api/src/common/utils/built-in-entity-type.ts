import type { BuiltInEntityType } from "@loreum/types";

/** The entity types every project has, in the order the app lists them. */
export const BUILT_IN_ENTITY_TYPES = [
  "CHARACTER",
  "LOCATION",
  "ORGANIZATION",
] as const satisfies readonly BuiltInEntityType[];

/** Plural display names, as the sidebar shows them. */
export const BUILT_IN_TYPE_PLURALS: Record<BuiltInEntityType, string> = {
  CHARACTER: "Characters",
  LOCATION: "Locations",
  ORGANIZATION: "Organizations",
};

/**
 * A built-in entity type from a route parameter, case-insensitively
 * ("character" or "CHARACTER"), or null for anything else, including ITEM.
 */
export function parseBuiltInEntityType(raw: string): BuiltInEntityType | null {
  const upper = raw.toUpperCase();
  return (BUILT_IN_ENTITY_TYPES as readonly string[]).includes(upper)
    ? (upper as BuiltInEntityType)
    : null;
}
