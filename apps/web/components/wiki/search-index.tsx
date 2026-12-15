"use client";

import { plotlinePath, scenePath, workPath } from "@/lib/wiki-paths";
import { createContext, useCallback, useContext, useRef } from "react";
import type { WikiSearchEntry } from "@loreum/types";

interface SearchIndexContextValue {
  worldSlug: string;
  /** Loads the world's index once and shares it with search and previews. */
  load: () => Promise<WikiSearchEntry[]>;
}

const SearchIndexContext = createContext<SearchIndexContextValue | null>(null);

export function SearchIndexProvider({
  worldSlug,
  children,
}: {
  worldSlug: string;
  children: React.ReactNode;
}) {
  const pending = useRef<Promise<WikiSearchEntry[]> | null>(null);

  const load = useCallback(() => {
    if (!pending.current) {
      pending.current = fetch(`/worlds/${worldSlug}/search.json`)
        .then((response) => {
          if (!response.ok) {
            throw new Error(`Search index returned ${response.status}`);
          }
          return response.json() as Promise<WikiSearchEntry[]>;
        })
        .catch((err: unknown) => {
          // Let the next attempt retry instead of caching the failure.
          pending.current = null;
          throw err;
        });
    }
    return pending.current;
  }, [worldSlug]);

  return (
    <SearchIndexContext value={{ worldSlug, load }}>
      {children}
    </SearchIndexContext>
  );
}

export function useSearchIndex() {
  const value = useContext(SearchIndexContext);
  if (!value) {
    throw new Error("useSearchIndex must be used inside SearchIndexProvider");
  }
  return value;
}

export function entryHref(worldSlug: string, entry: WikiSearchEntry) {
  const base = `/worlds/${worldSlug}`;
  switch (entry.kind) {
    case "entity":
      return `${base}/entities/${entry.slug}`;
    case "lore":
      return `${base}/lore/${entry.slug}`;
    case "event":
      return `${base}/timeline#event-${entry.id}`;
    case "plotline":
      return plotlinePath(worldSlug, entry.slug);
    case "work":
      return workPath(worldSlug, entry.slug);
    case "scene":
      return scenePath(worldSlug, entry.workSlug, entry.id);
  }
}

/** How well one query word matches a name: prefix, word start, anywhere, or not at all. */
function nameScore(name: string, word: string): number {
  if (name.startsWith(word)) return 6;
  if (name.includes(` ${word}`)) return 4;
  if (name.includes(word)) return 3;
  return 0;
}

/**
 * Ranks entries for a query: every word must appear in the title, one of an
 * entity's other names, or the description; name matches, and name prefixes
 * most, rank higher.
 */
export function rankEntries(entries: WikiSearchEntry[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const scored: { entry: WikiSearchEntry; score: number }[] = [];
  for (const entry of entries) {
    const names = [
      entry.title,
      ...(entry.kind === "entity" ? entry.otherNames : []),
    ].map((name) => name.toLowerCase());
    const rest =
      `${"label" in entry ? (entry.label ?? "") : ""} ${entry.summary ?? ""}`.toLowerCase();
    let score = 0;
    let matched = true;
    for (const word of words) {
      const best = Math.max(...names.map((name) => nameScore(name, word)));
      if (best > 0) score += best;
      else if (rest.includes(word)) score += 1;
      else {
        matched = false;
        break;
      }
    }
    if (matched) {
      if (entry.kind === "entity") score += 0.5;
      scored.push({ entry, score });
    }
  }
  return scored
    .sort(
      (a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title),
    )
    .map((s) => s.entry);
}
