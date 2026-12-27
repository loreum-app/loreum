import type { ExpectsValues } from "../api/types";
import type { LoreInfoboxField } from "./types";
import type { RecordKnowledgeChange } from "../knowledge";

export interface CreateLoreArticleRequest {
  /** Hide it from players and the public wiki. Defaults to false. */
  secret?: boolean;
  title: string;
  content: string;
  /** Secret sections of the text; see SecretSectionInput. */
  sections?: import("../sections").SecretSectionInput[];
  /** Who knows it, saved with it; authors only. */
  knowledge?: RecordKnowledgeChange;
  /** Category name; an unknown name creates the category. */
  category?: string | null;
  tags?: string[];
  entitySlugs?: string[];
  parentArticleSlug?: string | null;
  /** The timeline event the article is about; null clears it. */
  timelineEventId?: string | null;
  /** Slug of the era the article is about; null clears it. */
  eraSlug?: string | null;
  infobox?: LoreInfoboxField[];
}

export interface UpdateLoreArticleRequest extends ExpectsValues {
  /** Hide it from players and the public wiki. Defaults to false. */
  secret?: boolean;
  title?: string;
  content?: string;
  /** Secret sections of the text; see SecretSectionInput. */
  sections?: import("../sections").SecretSectionInput[];
  /** Who knows it, saved with it; authors only. */
  knowledge?: RecordKnowledgeChange;
  /** Category name; an unknown name creates the category, null uncategorises. */
  category?: string | null;
  tags?: string[];
  entitySlugs?: string[];
  parentArticleSlug?: string | null;
  /** The timeline event the article is about; null clears it. */
  timelineEventId?: string | null;
  /** Slug of the era the article is about; null clears it. */
  eraSlug?: string | null;
  /** Replaces the whole infobox; an empty list removes it. */
  infobox?: LoreInfoboxField[];
}

export interface CreateLoreCategoryRequest {
  name: string;
}

export interface UpdateLoreCategoryRequest {
  name: string;
}

export interface ReorderLoreCategoriesRequest {
  /** Every category id of the project, in the new order. */
  categoryIds: string[];
}

export interface LoreFilterParams {
  q?: string;
  category?: string;
  tag?: string;
  entity?: string;
}
