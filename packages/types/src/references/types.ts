/** Records a [[...]] reference can point at, by name. */
export type ReferenceTargetModel =
  "Entity" | "LoreArticle" | "TimelineEvent" | "Quest";

/** Records whose body text can hold [[...]] references. */
export type ReferenceSourceModel =
  | "Entity"
  | "LoreArticle"
  | "TimelineEvent"
  | "Plotline"
  | "PlotPoint"
  | "Work"
  | "Chapter"
  | "Scene"
  | "Quest"
  | "Conversation";

export type ReferenceTargetKind =
  | "CHARACTER"
  | "LOCATION"
  | "ORGANIZATION"
  | "ITEM"
  | "LORE"
  | "EVENT"
  | "QUEST";

/** What a reference points at. */
export interface ReferenceTarget {
  model: ReferenceTargetModel;
  id: string;
  name: string;
  /** Null for timeline events, which are addressed by id. */
  slug: string | null;
  kind: ReferenceTargetKind;
  itemTypeId: string | null;
  itemTypeSlug: string | null;
  itemTypeName: string | null;
  summary: string | null;
  imageUrl: string | null;
  imageCrop: import("../images").ImageCrop | null;
}

export type ReferenceResolution =
  | { status: "resolved"; target: ReferenceTarget }
  | {
      status: "unresolved";
      /**
       * Records with a similar name, closest first; only where the caller
       * asked for suggestions (the workspace and MCP write reports).
       */
      suggestions?: ReferenceTarget[];
    }
  | { status: "ambiguous"; candidates: ReferenceTarget[] };

/** Response of GET .../references/resolve: written target to resolution. */
export type ReferenceResolutions = Record<string, ReferenceResolution>;

/** Where a reference was written. */
export interface ReferenceSource {
  model: ReferenceSourceModel;
  id: string;
  title: string;
  slug: string | null;
  /** For entities: CHARACTER, LOCATION, ORGANIZATION, or ITEM. */
  entityType: string | null;
  itemTypeSlug: string | null;
  /** The plotline of a plot point, or the work of a chapter or scene. */
  parent: {
    model: string;
    id: string;
    title: string;
    slug: string | null;
    /** The work's format; set only when the parent is a work. */
    format?: import("../storyboard").WorkFormat;
  } | null;
}

export interface ReferenceMention {
  /**
   * The text field. One of several texts in a record has its own field:
   * "infobox.<index>" in an article, "card.<id>" in a quest, and "line.<id>"
   * in a conversation.
   */
  field: string;
  snippet: string;
}

/** One entry of GET .../references/backlinks. */
export interface Backlink {
  source: ReferenceSource;
  mentions: ReferenceMention[];
}

/** One entry of GET /projects/:slug/references/unresolved. */
export interface UnresolvedReferenceSource {
  source: ReferenceSource;
  references: {
    field: string;
    target: string;
    label: string | null;
    isPrivate: boolean;
    status: "unresolved" | "ambiguous";
    /** The records an ambiguous reference matches; empty when unresolved. */
    candidates: ReferenceTarget[];
    /** Records with a similar name, for an unresolved reference. */
    suggestions: ReferenceTarget[];
  }[];
}
