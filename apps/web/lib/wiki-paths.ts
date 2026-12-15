/** Paths of public wiki pages. */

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
