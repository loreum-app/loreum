import { API_URL } from "./api";

/**
 * How long a rendered wiki page may be served before it is rebuilt. The API
 * also asks the web app to drop a world's cached data when the world changes
 * (see app/api/wiki-revalidate), so this is the delay only when that request
 * fails or isn't configured.
 */
export const WIKI_REVALIDATE_SECONDS = 60;

/** The cache tag on every public wiki request for one world. */
export function worldCacheTag(worldSlug: string) {
  return `world:${worldSlug}`;
}

/** The world slug of a wiki API path such as /worlds/<slug>/timeline. */
function worldSlugOf(path: string): string | null {
  const match = /^\/worlds\/([^/?#]+)/.exec(path);
  return match?.[1] ?? null;
}

/**
 * Server-side fetch for the public wiki API. Returns null on 404 so pages can
 * call notFound(); any other failure throws, so the error boundary renders
 * instead of an empty page that looks like a world with no content.
 */
export async function wikiGet<T>(path: string): Promise<T | null> {
  const worldSlug = worldSlugOf(path);
  const response = await fetch(`${API_URL}${path}`, {
    next: {
      revalidate: WIKI_REVALIDATE_SECONDS,
      tags: worldSlug ? [worldCacheTag(worldSlug)] : [],
    },
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Public wiki API returned ${response.status} for ${path}`);
  }
  return (await response.json()) as T;
}

export function worldPath(worldSlug: string, path = "") {
  return `/worlds/${worldSlug}${path}`;
}

/*
 * Storyboard URLs. Plotlines and works have pages; plot points are sections of
 * their plotline's page, and chapters and scenes are sections of their work's.
 */
export function plotlinePath(worldSlug: string, plotlineSlug: string) {
  return worldPath(worldSlug, `/storyboard/plotlines/${plotlineSlug}`);
}

export function plotPointPath(
  worldSlug: string,
  plotlineSlug: string,
  plotPointId: string,
) {
  return `${plotlinePath(worldSlug, plotlineSlug)}#point-${plotPointId}`;
}

export function workPath(worldSlug: string, workSlug: string) {
  return worldPath(worldSlug, `/storyboard/works/${workSlug}`);
}

export function chapterPath(
  worldSlug: string,
  workSlug: string,
  chapterNumber: number,
) {
  return `${workPath(worldSlug, workSlug)}#chapter-${chapterNumber}`;
}

export function scenePath(
  worldSlug: string,
  workSlug: string,
  sceneId: string,
) {
  return `${workPath(worldSlug, workSlug)}#scene-${sceneId}`;
}
