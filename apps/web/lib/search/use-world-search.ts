"use client";

import { useCallback, useEffect, useState } from "react";
import type { SearchCountKey, SearchResponse } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { filterParams } from "./result-links";

/** The longest query the API accepts. */
export const MAX_QUERY_LENGTH = 200;
/** How long typing must pause before a search is sent. */
const TYPING_PAUSE_MS = 120;
/** After this long without an answer the search is called slow. */
const SLOW_AFTER_MS = 1_500;

export interface WorldSearch {
  /** The last answer, which can be for an earlier query while one loads. */
  found: SearchResponse | null;
  /**
   * "ready" when `found` answers the current query. "idle" without a query.
   * "slow" is a search that has been loading for a while.
   */
  status: "idle" | "loading" | "slow" | "ready" | "failed";
  /** What to tell the user about a failed search. */
  error: string | null;
  retry: () => void;
  /** Whether more results than `found` has can be loaded. */
  hasMore: boolean;
  more: "idle" | "loading" | "failed";
  loadMore: () => void;
}

function searchPath(
  projectSlug: string,
  query: string,
  kind: SearchCountKey | null,
  limit: number,
  offset: number,
): string {
  const params = new URLSearchParams({
    q: query,
    ...(kind && filterParams(kind)),
    limit: String(limit),
    ...(offset > 0 && { offset: String(offset) }),
  });
  return `/projects/${projectSlug}/search?${params}`;
}

function failureText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return "You searched many times in a short while. Wait a moment, then try again.";
    }
    // The API says what to change about a search that takes too long.
    if (error.status === 503) return error.message;
  }
  return "The search didn't work. Check your connection, then try again.";
}

type Answer =
  | { path: string; status: "ready"; found: SearchResponse }
  | { path: string; status: "failed"; error: string };

/**
 * Searches a world as `typed` changes. An answer to an earlier query never
 * replaces a later one, and the request for it is cancelled.
 */
export function useWorldSearch(
  projectSlug: string,
  typed: string,
  { kind = null, limit }: { kind?: SearchCountKey | null; limit: number },
): WorldSearch {
  const query = typed.trim().slice(0, MAX_QUERY_LENGTH);
  const path = query ? searchPath(projectSlug, query, kind, limit, 0) : null;
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [found, setFound] = useState<SearchResponse | null>(null);
  const [slowPath, setSlowPath] = useState<string | null>(null);
  const [more, setMore] = useState<{
    path: string;
    status: "loading" | "failed";
  } | null>(null);

  useEffect(() => {
    if (path === null) return;
    const request = new AbortController();
    let slow: ReturnType<typeof setTimeout> | undefined;
    const typing = setTimeout(() => {
      slow = setTimeout(() => setSlowPath(path), SLOW_AFTER_MS);
      api<SearchResponse>(path, { signal: request.signal })
        .then((response) => {
          if (request.signal.aborted) return;
          setAnswer({ path, status: "ready", found: response });
          setFound(response);
        })
        .catch((error: unknown) => {
          if (request.signal.aborted) return;
          setAnswer({ path, status: "failed", error: failureText(error) });
        })
        .finally(() => {
          clearTimeout(slow);
          if (!request.signal.aborted) setSlowPath(null);
        });
    }, TYPING_PAUSE_MS);
    return () => {
      request.abort();
      clearTimeout(typing);
      clearTimeout(slow);
      setSlowPath(null);
    };
  }, [path, attempt]);

  const current = path !== null && answer?.path === path ? answer : null;
  const ready = current?.status === "ready" ? current.found : null;

  const loadMore = useCallback(() => {
    if (path === null || ready === null) return;
    setMore({ path, status: "loading" });
    const offset = ready.results.length;
    api<SearchResponse>(searchPath(projectSlug, query, kind, limit, offset))
      .then((next) => {
        setMore(null);
        // A page for a query the user has since left is dropped.
        setAnswer((shown) => {
          if (shown?.path !== path || shown.status !== "ready") return shown;
          const known = new Set(shown.found.results.map(({ id }) => id));
          return {
            ...shown,
            found: {
              ...next,
              // Records can be deleted between pages; an empty page is the end.
              total: next.results.length
                ? next.total
                : shown.found.results.length,
              results: [
                ...shown.found.results,
                ...next.results.filter(({ id }) => !known.has(id)),
              ],
            },
          };
        });
      })
      .catch(() => setMore({ path, status: "failed" }));
  }, [path, ready, projectSlug, query, kind, limit]);

  return {
    found: path === null ? null : (ready ?? found),
    status:
      path === null
        ? "idle"
        : (current?.status ?? (slowPath === path ? "slow" : "loading")),
    error: current?.status === "failed" ? current.error : null,
    retry: () => {
      setAnswer(null);
      setAttempt((count) => count + 1);
    },
    hasMore: ready !== null && ready.results.length < ready.total,
    more: more?.path === path && more !== null ? more.status : "idle",
    loadMore,
  };
}
