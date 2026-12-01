"use client";

import { useEffect, useState } from "react";
import { referenceKey, splitTarget } from "@loreum/references";
import { api } from "@/lib/api";

/** A record that [[references]] can link to, as the project search returns it. */
export interface SearchHit {
  kind: "entity" | "lore" | "timeline" | "scene";
  id: string;
  name: string;
  detail?: string | null;
}

/** The type prefix a reference to this hit would use when its name is shared. */
const PREFIX: Record<string, string> = {
  CHARACTER: "Character",
  LOCATION: "Location",
  ORGANIZATION: "Organization",
  ITEM: "Item",
  lore: "Lore",
  timeline: "Event",
};

function prefixOf(hit: SearchHit): string {
  return (
    (hit.kind === "entity" ? PREFIX[hit.detail ?? ""] : PREFIX[hit.kind]) ?? ""
  );
}

export function kindLabel(hit: SearchHit): string {
  return prefixOf(hit) || hit.kind;
}

/**
 * An unfinished "[[..." just before the caret: where it starts and what has
 * been typed after the brackets. Null when the caret is not inside one.
 */
export function openReferenceAt(
  text: string,
  caret: number,
): { start: number; typed: string } | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf("[[");
  if (start === -1 || before[start - 1] === "\\") return null;
  const typed = before.slice(start + 2);
  if (/[\n\]|]/.test(typed) || typed.length > 80) return null;
  return { start, typed };
}

/**
 * The target a reference to `hit` should name: its name, with a type prefix
 * when the user typed one or when another hit shares the name.
 */
export function referenceTargetFor(
  hit: SearchHit,
  typed: string,
  hits: SearchHit[],
): string {
  const typedPrefix = splitTarget(typed).prefix;
  const shared =
    hits.filter((h) => referenceKey(h.name) === referenceKey(hit.name)).length >
    1;
  const prefix = typedPrefix ?? (shared ? prefixOf(hit) : "");
  return prefix ? `${prefix}:${hit.name}` : hit.name;
}

/** What to insert for a chosen hit, given what was typed and the other hits. */
export function referenceFor(
  hit: SearchHit,
  typed: string,
  hits: SearchHit[],
): string {
  return `[[${referenceTargetFor(hit, typed, hits)}]]`;
}

/**
 * Records matching `typed` (a reference target as typed, so a type prefix is
 * ignored for matching). Waits briefly after the last change before
 * searching; an empty query clears the results.
 */
export function useRecordSearch(
  projectSlug: string,
  typed: string,
): { hits: SearchHit[]; settled: boolean } {
  const query = splitTarget(typed).name.trim();
  // The latest results and the query they answer. While a new search is
  // pending, the previous results stay visible.
  const [results, setResults] = useState<{ query: string; hits: SearchHit[] }>({
    query: "",
    hits: [],
  });

  useEffect(() => {
    if (!query) return;
    let stale = false;
    const timer = setTimeout(() => {
      const qs = new URLSearchParams({
        q: query,
        types: "entity,lore,timeline",
        limit: "8",
      });
      api<{ results: SearchHit[] }>(`/projects/${projectSlug}/search?${qs}`)
        .then((res) => {
          if (!stale) setResults({ query, hits: res.results });
        })
        .catch(() => {
          // A failed search shows no suggestions; typing again retries.
          if (!stale) setResults({ query, hits: [] });
        });
    }, 120);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [projectSlug, query]);

  return {
    hits: query ? results.hits : [],
    settled: !query || results.query === query,
  };
}
