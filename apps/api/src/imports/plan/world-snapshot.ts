import type { FieldDefinition, ImportKind, WorldKind } from "@loreum/types";

/** The types of a world with their fields. */
export interface WorldTypes {
  /** What the world is made for; null for one that doesn't exist yet. */
  kind: WorldKind | null;
  usePronouns: boolean;
  /** The custom fields of the built-in types. */
  fields: Record<BuiltInKind, FieldDefinition[]>;
  types: {
    id: string;
    slug: string;
    name: string;
    fields: FieldDefinition[];
  }[];
}

/** What planning an import needs to know of the world it goes into. */
export interface WorldSnapshot extends WorldTypes {
  records: WorldRecord[];
  tags: string[];
}

export type BuiltInKind = "CHARACTER" | "LOCATION" | "ORGANIZATION";

export interface WorldRecord {
  id: string;
  slug: string;
  name: string;
  /** With the type's name as the world writes it; null for an untyped item. */
  kind: ImportKind | null;
  secret: boolean;
}

export const EMPTY_WORLD: WorldSnapshot = {
  kind: null,
  usePronouns: false,
  fields: { CHARACTER: [], LOCATION: [], ORGANIZATION: [] },
  types: [],
  records: [],
  tags: [],
};
