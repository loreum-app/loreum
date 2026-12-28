import type { SearchCountKey, SearchResult } from "./types";

export interface SearchResponse {
  query: string;
  results: SearchResult[];
  /** How many records match with the filters given. */
  total: number;
  /** How many records match without the filters, by kind. */
  counts: Partial<Record<SearchCountKey, number>>;
  /** Set while records from before the search index are still being added. */
  preparing?: true;
}
