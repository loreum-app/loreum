import type { SearchCountKey, SearchResult } from "@loreum/types";
import { entityPath } from "@/lib/references";

/** What one record of each kind is called, and the filter for all of them. */
export const KIND_NAMES: Record<SearchCountKey, { one: string; many: string }> =
  {
    character: { one: "Character", many: "Characters" },
    location: { one: "Location", many: "Locations" },
    organization: { one: "Organization", many: "Organizations" },
    item: { one: "Item", many: "Items" },
    lore: { one: "Lore", many: "Lore" },
    quest: { one: "Quest", many: "Quests" },
    conversation: { one: "Conversation", many: "Conversations" },
    timeline: { one: "Event", many: "Events" },
    era: { one: "Era", many: "Eras" },
    scene: { one: "Scene", many: "Scenes" },
    chapter: { one: "Chapter", many: "Chapters" },
    work: { one: "Work", many: "Works" },
    plotline: { one: "Plotline", many: "Plotlines" },
    plot_point: { one: "Plot point", many: "Plot points" },
    plot_structure: { one: "Plot structure", many: "Plot structures" },
    map: { one: "Map", many: "Maps" },
    relationship: { one: "Relationship", many: "Relationships" },
    note: { one: "Note", many: "Notes" },
    tag: { one: "Tag", many: "Tags" },
    style_guide: { one: "Style guide", many: "Style guide" },
  };

/** Every filter, in the order the search page shows them. */
export const COUNT_KEYS = Object.keys(KIND_NAMES) as SearchCountKey[];

const ENTITY_KEYS: Record<string, SearchCountKey> = {
  CHARACTER: "character",
  LOCATION: "location",
  ORGANIZATION: "organization",
  ITEM: "item",
};

/** The filter a result is counted under. */
export function countKeyOf(result: SearchResult): SearchCountKey {
  if (result.kind !== "entity") return result.kind;
  return ENTITY_KEYS[result.detail ?? ""] ?? "item";
}

/** What a result is, in words: "Character", or its custom type's name. */
export function resultKindName(result: SearchResult): string {
  return result.itemType?.name ?? KIND_NAMES[countKeyOf(result)].one;
}

/** The search parameters that return only what a filter counts. */
export function filterParams(key: SearchCountKey): Record<string, string> {
  const entityType = Object.keys(ENTITY_KEYS).find(
    (type) => ENTITY_KEYS[type] === key,
  );
  return entityType ? { types: "entity", entityType } : { types: key };
}

/** The workspace page that shows a result. */
export function resultHref(projectSlug: string, result: SearchResult): string {
  const base = `/projects/${projectSlug}`;
  const id = encodeURIComponent(result.id);
  const slug = result.slug ?? "";
  const parent = result.parentSlug ?? "";
  switch (result.kind) {
    case "entity":
      return entityPath(
        projectSlug,
        result.detail ?? null,
        result.itemType?.slug ?? null,
        slug,
      );
    case "lore":
      return `${base}/lore/${slug}`;
    case "quest":
      return `${base}/quests/${slug}`;
    case "conversation":
      return `${base}/quests/conversations/${slug}`;
    case "timeline":
      return `${base}/timeline?event=${id}`;
    case "era":
      return `${base}/timeline?era=${id}`;
    case "scene":
      return `${base}/storyboard/works/${parent}/scenes/${id}`;
    case "chapter":
      return `${base}/storyboard/works/${parent}/manuscript?chapter=${id}`;
    case "work":
      return `${base}/storyboard/works/${slug}`;
    case "plotline":
      return `${base}/storyboard/plotlines/${slug}`;
    case "plot_point":
      return `${base}/storyboard/plotlines/${parent}`;
    case "plot_structure":
      return `${base}/storyboard/structures`;
    case "map":
      return `${base}/maps/${slug}`;
    case "relationship":
      return `${base}/relationships?view=list&focus=${encodeURIComponent(parent)}`;
    case "note":
      return `${base}/notes?note=${id}`;
    case "tag":
      return `${base}/tags`;
    case "style_guide":
      return `${base}/style-guide`;
  }
}

/** The address of the search page for a query and filter. */
export function searchPageHref(
  projectSlug: string,
  query: string,
  kind: SearchCountKey | null = null,
): string {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (kind) params.set("kind", kind);
  const suffix = params.toString();
  return `/projects/${projectSlug}/search${suffix ? `?${suffix}` : ""}`;
}
