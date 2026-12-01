"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  ReferenceResolutions,
  ReferenceSource,
  ReferenceTarget,
} from "@loreum/types";
import { api } from "@/lib/api";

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
      return `/projects/${projectSlug}/timeline`;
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
      return `${base}/timeline`;
    case "Plotline":
      return `${base}/storyboard/plotlines/${source.slug}`;
    case "PlotPoint":
      return `${base}/storyboard/plotlines/${source.parent?.slug ?? ""}`;
    case "Work":
      return `${base}/storyboard/works/${source.slug}`;
    case "Chapter":
    case "Scene":
      return `${base}/storyboard/works/${source.parent?.slug ?? ""}`;
  }
}

/*
 * Resolutions are cached per project and requested in batches: every
 * reference rendered in the same tick shares one request.
 */
type Listener = () => void;

interface ProjectCache {
  resolved: ReferenceResolutions;
  pending: Set<string>;
  listeners: Set<Listener>;
  timer: ReturnType<typeof setTimeout> | null;
}

const caches = new Map<string, ProjectCache>();
const BATCH_LIMIT = 200;

function cacheFor(projectSlug: string): ProjectCache {
  let cache = caches.get(projectSlug);
  if (!cache) {
    cache = {
      resolved: {},
      pending: new Set(),
      listeners: new Set(),
      timer: null,
    };
    caches.set(projectSlug, cache);
  }
  return cache;
}

function flush(projectSlug: string) {
  const cache = cacheFor(projectSlug);
  cache.timer = null;
  const targets = [...cache.pending].slice(0, BATCH_LIMIT);
  if (!targets.length) return;
  for (const t of targets) cache.pending.delete(t);
  const qs = new URLSearchParams();
  for (const t of targets) qs.append("target", t);
  api<ReferenceResolutions>(`/projects/${projectSlug}/references/resolve?${qs}`)
    .then((result) => {
      Object.assign(cache.resolved, result);
      cache.listeners.forEach((l) => l());
    })
    .catch(() => {
      // References stay plain text when resolution fails; the text itself is intact.
    });
  if (cache.pending.size) cache.timer = setTimeout(() => flush(projectSlug), 0);
}

/** Forgets cached resolutions, e.g. after a save that may change what names exist. */
export function invalidateReferences(projectSlug: string) {
  const cache = cacheFor(projectSlug);
  cache.resolved = {};
  cache.listeners.forEach((l) => l());
}

/** Resolutions for the given targets, fetched once per project and target. */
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
      if (!(t in cache.resolved)) {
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
