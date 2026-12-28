/** Every kind of record the search in a world finds. */
export const SEARCH_KINDS = [
  "entity",
  "lore",
  "quest",
  "conversation",
  "timeline",
  "era",
  "scene",
  "chapter",
  "work",
  "plotline",
  "plot_point",
  "plot_structure",
  "map",
  "relationship",
  "note",
  "tag",
  "style_guide",
] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

/**
 * How results are counted for filters: by kind, with entities by their
 * built-in type.
 */
export type SearchCountKey =
  | "character"
  | "location"
  | "organization"
  | "item"
  | Exclude<SearchKind, "entity">;

/** An item's custom type, as search results describe it. */
export interface SearchItemType {
  slug: string;
  name: string;
  icon: string | null;
  color: string | null;
}

/** The start and end of a match, as offsets into the text it is in. */
export type SearchMark = [start: number, end: number];

export interface SearchResult {
  kind: SearchKind;
  id: string;
  /** Absent for records addressed by id, such as scenes and events. */
  slug?: string;
  name: string;
  /**
   * What tells records of one kind apart: entity type, lore category, event
   * date and significance, the work and chapter of a scene, quest status.
   */
  detail?: string | null;
  /** Entities only: the item's custom type, or null when it has none. */
  itemType?: SearchItemType | null;
  /** The slug of the work or plotline whose page shows the record. */
  parentSlug?: string;
  /**
   * Entities only: the other name the query matched, when it did not match
   * the main name.
   */
  matchedName?: string;
  /** Plain text around the match, or the beginning of the record's text. */
  excerpt: string | null;
  /** Where the query matches; absent when a result has no match to show. */
  marks?: {
    name?: SearchMark[];
    matchedName?: SearchMark[];
    excerpt?: SearchMark[];
  };
}
