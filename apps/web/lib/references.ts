"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  ReferenceResolutions,
  ReferenceSource,
  ReferenceTarget,
} from "@loreum/types";
import { api, onWorldWrite } from "@/lib/api";

const ENTITY_ROUTE: Record<string, string> = {
  CHARACTER: "characters",
  LOCATION: "locations",
  ORGANIZATION: "organizations",
};

/** The app route for an entity, by its type (custom-typed items use their type's slug). */
export function entityPath(
  projectSlug: string,
  entityType: string | null,
  itemTypeSlug: string | null,
  slug: string | null,
): string {
  const segment =
    (entityType && ENTITY_ROUTE[entityType]) ?? itemTypeSlug ?? "items";
  return `/projects/${projectSlug}/entities/${segment}/${slug ?? ""}`;
}

/** The app page of an entity. */
export function appHrefForEntity(
  projectSlug: string,
  entity: { type: string; slug: string; itemTypeSlug: string | null },
): string {
  return entityPath(projectSlug, entity.type, entity.itemTypeSlug, entity.slug);
}

/** Where a resolved reference links to inside the app. */
export function appHrefForTarget(
  projectSlug: string,
  target: ReferenceTarget,
): string {
  switch (target.model) {
    case "Entity":
      return entityPath(
        projectSlug,
        target.kind,
        target.itemTypeSlug,
        target.slug,
      );
    case "LoreArticle":
      return `/projects/${projectSlug}/lore/${target.slug}`;
    case "TimelineEvent":
      return `/projects/${projectSlug}/timeline?event=${target.id}`;
    case "Quest":
      return `/projects/${projectSlug}/quests/${target.slug}`;
  }
}

/** Where a record that holds a reference lives inside the app. */
export function appHrefForSource(
  projectSlug: string,
  source: ReferenceSource,
): string {
  const base = `/projects/${projectSlug}`;
  switch (source.model) {
    case "Entity":
      return entityPath(
        projectSlug,
        source.entityType,
        source.itemTypeSlug,
        source.slug,
      );
    case "LoreArticle":
      return `${base}/lore/${source.slug}`;
    case "TimelineEvent":
      return `${base}/timeline?event=${source.id}`;
    case "Plotline":
      return `${base}/storyboard/plotlines/${source.slug}`;
    case "PlotPoint":
      return `${base}/storyboard/plotlines/${source.parent?.slug ?? ""}`;
    case "Work":
      return `${base}/storyboard/works/${source.slug}`;
    case "Chapter":
    case "Scene":
      return `${base}/storyboard/works/${source.parent?.slug ?? ""}`;
    case "Quest":
      return `${base}/quests/${source.slug}`;
    case "Conversation":
      return `${base}/quests/conversations/${source.slug}`;
  }
}

/*
 * Resolutions are cached per project and requested in batches: every
 * reference rendered in the same tick shares one request. A cached
 * resolution is shown until a fresh one arrives, and it goes stale (is
 * fetched again) after any successful write the app makes to its world,
 * when the tab becomes visible or regains focus, and once it is
 * REFERENCE_CACHE_LIFETIME_MS old, so renames made in another tab, by an AI
 * client, or by another person show up without a reload.
 */
type Listener = () => void;

/** How long a cached resolution is used before it is fetched again. */
export const REFERENCE_CACHE_LIFETIME_MS = 60_000;

interface ProjectCache {
  resolved: ReferenceResolutions;
  /** When each target was resolved, and in which generation. */
  fetched: Map<string, { at: number; generation: number }>;
  /** Raised to make every cached resolution stale at once. */
  generation: number;
  pending: Set<string>;
  listeners: Set<Listener>;
  timer: ReturnType<typeof setTimeout> | null;
  /** Fires when the oldest cached resolution outlives its lifetime. */
  expiry: ReturnType<typeof setTimeout> | null;
}

const caches = new Map<string, ProjectCache>();
const BATCH_LIMIT = 200;

function cacheFor(projectSlug: string): ProjectCache {
  let cache = caches.get(projectSlug);
  if (!cache) {
    cache = {
      resolved: {},
      fetched: new Map(),
      generation: 0,
      pending: new Set(),
      listeners: new Set(),
      timer: null,
      expiry: null,
    };
    caches.set(projectSlug, cache);
  }
  return cache;
}

function isFresh(cache: ProjectCache, target: string): boolean {
  const fetched = cache.fetched.get(target);
  return (
    fetched !== undefined &&
    fetched.generation === cache.generation &&
    Date.now() - fetched.at < REFERENCE_CACHE_LIFETIME_MS
  );
}

function flush(projectSlug: string) {
  const cache = cacheFor(projectSlug);
  cache.timer = null;
  const targets = [...cache.pending].slice(0, BATCH_LIMIT);
  if (!targets.length) return;
  for (const t of targets) cache.pending.delete(t);
  const generation = cache.generation;
  const qs = new URLSearchParams();
  for (const t of targets) qs.append("target", t);
  api<ReferenceResolutions>(`/projects/${projectSlug}/references/resolve?${qs}`)
    .then((result) => {
      const at = Date.now();
      for (const t of targets) {
        // An answer to an older request than the one already applied would
        // bring back what it replaced.
        const applied = cache.fetched.get(t);
        if (applied && applied.generation > generation) continue;
        if (t in result) cache.resolved[t] = result[t]!;
        cache.fetched.set(t, { at, generation });
      }
      if (!cache.expiry) {
        cache.expiry = setTimeout(() => {
          cache.expiry = null;
          revalidateReferences(projectSlug);
        }, REFERENCE_CACHE_LIFETIME_MS);
      }
      cache.listeners.forEach((l) => l());
    })
    .catch(() => {
      // References stay plain text when resolution fails; the text itself is intact.
    });
  if (cache.pending.size) cache.timer = setTimeout(() => flush(projectSlug), 0);
}

/**
 * Marks a world's cached resolutions stale, so the references on screen are
 * fetched again; they keep showing the old ones until the new ones arrive.
 */
export function revalidateReferences(projectSlug: string) {
  const cache = caches.get(projectSlug);
  if (!cache) return;
  cache.generation += 1;
  cache.listeners.forEach((l) => l());
}

function revalidateAll() {
  for (const projectSlug of caches.keys()) revalidateReferences(projectSlug);
}

// Returning to a tab fires both visibilitychange and focus, in separate
// tasks; one return should fetch once.
const RETURN_WINDOW_MS = 1_000;
let lastReturn = 0;
function revalidateOnReturn() {
  const now = Date.now();
  if (now - lastReturn < RETURN_WINDOW_MS) return;
  lastReturn = now;
  revalidateAll();
}

/** Forgets every cached resolution and timer; for tests. */
export function resetReferenceCaches() {
  for (const cache of caches.values()) {
    if (cache.timer) clearTimeout(cache.timer);
    if (cache.expiry) clearTimeout(cache.expiry);
  }
  caches.clear();
  lastReturn = 0;
}

// A write the app makes may rename what references point at.
onWorldWrite(revalidateReferences);
if (typeof window !== "undefined") {
  window.addEventListener("focus", revalidateOnReturn);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") revalidateOnReturn();
  });
}

/** Resolutions for the given targets, kept fresh as described above. */
export function useReferenceResolutions(
  projectSlug: string,
  targets: string[],
): ReferenceResolutions | undefined {
  const key = useMemo(() => [...new Set(targets)].sort().join("\n"), [targets]);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const cache = cacheFor(projectSlug);
    const listener = () => setVersion((v) => v + 1);
    cache.listeners.add(listener);
    return () => {
      cache.listeners.delete(listener);
    };
  }, [projectSlug]);

  useEffect(() => {
    if (!key) return;
    const cache = cacheFor(projectSlug);
    let queued = false;
    for (const t of key.split("\n")) {
      if (!isFresh(cache, t)) {
        cache.pending.add(t);
        queued = true;
      }
    }
    if (queued && !cache.timer) {
      cache.timer = setTimeout(() => flush(projectSlug), 0);
    }
  }, [projectSlug, key, version]);

  return useMemo(() => {
    if (!key) return {};
    const cache = cacheFor(projectSlug);
    const out: ReferenceResolutions = {};
    for (const t of key.split("\n")) {
      const r = cache.resolved[t];
      if (!r) return undefined;
      out[t] = r;
    }
    return out;
    // version re-reads the cache after a batch lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectSlug, key, version]);
}
