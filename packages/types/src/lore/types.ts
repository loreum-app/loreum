import type { EntityType } from "../entity-types";

export interface LoreArticleRef {
  id: string;
  title: string;
  slug: string;
}

/** One label/value fact in an article's infobox, e.g. "Founded" / "Year 412". */
export interface LoreInfoboxField {
  label: string;
  value: string;
}

/** A named, ordered group of lore articles. */
export interface LoreCategory {
  id: string;
  name: string;
  /** Position in the project's category order, starting at 0. */
  sortOrder: number;
  /** Articles filed in this category. */
  articleCount: number;
}

export interface LoreArticle {
  /** Hidden from players and the public wiki. */
  secret: boolean;
  id: string;
  projectId: string;
  title: string;
  slug: string;
  content: string;
  /** The text's secret sections. Only authors get them. */
  sections?: import("../sections").SecretSection[];
  /** Name of the category the article is filed in. */
  category: string | null;
  categoryId: string | null;
  parentArticleId: string | null;
  infobox: LoreInfoboxField[];
  timelineEventId: string | null;
  eraId: string | null;
  createdAt: string;
  updatedAt: string;
  /** The timeline event the article is about. */
  timelineEvent?: { id: string; name: string; date: string } | null;
  /** The era the article is about. */
  era?: { id: string; name: string; slug: string } | null;
  // Populated when included
  parentArticle?: LoreArticleRef | null;
  /** Parent chain from the top-level article down to the direct parent. */
  ancestors?: LoreArticleRef[];
  childArticles?: LoreArticleRef[];
  entities?: LoreArticleEntityLink[];
  tags?: import("../tags").Tag[];
  loreArticleTags?: { tag: import("../tags").Tag }[];
}

export interface LoreArticleSummary {
  id: string;
  /** Present for authors only; see LoreArticle.secret. */
  secret?: boolean;
  title: string;
  slug: string;
  category: string | null;
  categoryId: string | null;
  parentArticleId: string | null;
  createdAt: string;
  updatedAt: string;
  parentArticle?: LoreArticleRef | null;
}

export interface LoreArticleEntityLink {
  entityId: string;
  entity?: {
    id: string;
    name: string;
    slug: string;
    type: EntityType;
    /** Slug of a custom-typed item's type, which its page is routed by. */
    itemTypeSlug: string | null;
  };
}

/** A lore article as the timeline lists it, at its event or era. */
export interface TimelineLoreArticle {
  id: string;
  title: string;
  slug: string;
}
