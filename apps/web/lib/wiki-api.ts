import { API_URL } from "./api";

/** How long a rendered wiki page may be served before it is rebuilt. */
export const WIKI_REVALIDATE_SECONDS = 60;

/**
 * Server-side fetch for the public wiki API. Returns null on 404 so pages can
 * call notFound(); any other failure throws, so the error boundary renders
 * instead of an empty page that looks like a world with no content.
 */
export async function wikiGet<T>(path: string): Promise<T | null> {
  const response = await fetch(`${API_URL}${path}`, {
    next: { revalidate: WIKI_REVALIDATE_SECONDS },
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
