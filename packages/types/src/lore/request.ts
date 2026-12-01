import type { LoreInfoboxField } from "./types";

export interface CreateLoreArticleRequest {
  title: string;
  content: string;
  /** Category name; an unknown name creates the category. */
  category?: string | null;
  tags?: string[];
  entitySlugs?: string[];
  parentArticleSlug?: string | null;
  infobox?: LoreInfoboxField[];
}

export interface UpdateLoreArticleRequest {
  title?: string;
  content?: string;
  /** Category name; an unknown name creates the category, null uncategorises. */
  category?: string | null;
  tags?: string[];
  entitySlugs?: string[];
  parentArticleSlug?: string | null;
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
