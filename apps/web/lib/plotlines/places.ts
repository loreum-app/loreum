import { isPlotPointWritten, type ScenePlace } from "@loreum/types";

/** A place in the story as people read it: 0.62 is "62%". */
export const percent = (position: number) => `${Math.round(position * 100)}%`;

/** A usual position as its input shows it: 0.055 is "5.5", null is "". */
export function percentInput(position: number | null): string {
  return position === null ? "" : String(Number((position * 100).toFixed(2)));
}

/**
 * The position an input's text stands for: a number from 0 to 1, null when
 * it is empty, or undefined when it isn't a percentage from 0 to 100. Text
 * that still reads as `stored` gives `stored` back, which can hold more
 * digits than the input shows.
 */
export function positionFrom(
  text: string,
  stored: number | null = null,
): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  if (trimmed === percentInput(stored)) return stored;
  if (!/^\d*\.?\d+$|^\d+\.$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return value <= 100 ? Number((value / 100).toFixed(6)) : undefined;
}

export const INVALID_POSITION = "Enter a percentage from 0 to 100.";

/** Whether the writer has written something in a plot point. */
export function isWritten(point: {
  title: string;
  label: string | null;
  description: string | null;
  scene: object | null;
  timelineEvent: object | null;
  location: object | null;
  entities: readonly object[];
}): boolean {
  const { scene, timelineEvent, location, entities } = point;
  return isPlotPointWritten({
    ...point,
    linked: Boolean(scene || timelineEvent || location || entities.length),
  });
}

interface Placed {
  scenePlace?: ScenePlace | null;
}

/** The works that these plot points have scenes in, the most used first. */
export function worksOf(points: readonly Placed[]): ScenePlace["work"][] {
  const counted = new Map<
    string,
    { work: ScenePlace["work"]; count: number }
  >();
  for (const { scenePlace } of points) {
    if (!scenePlace) continue;
    const { work } = scenePlace;
    const entry = counted.get(work.id) ?? { work, count: 0 };
    counted.set(work.id, { ...entry, count: entry.count + 1 });
  }
  return [...counted.values()]
    .sort((a, b) => b.count - a.count)
    .map(({ work }) => work);
}

/**
 * "Usually around 50%. Yours is at 62%.", or null for a plot point without a
 * usual position. `severalWorks` adds the work's title, because percentages
 * of different works can't be compared.
 */
export function placeSentence(
  point: Placed & { targetPosition: number | null },
  severalWorks: boolean,
): string | null {
  if (point.targetPosition === null) return null;
  const usual = `Usually around ${percent(point.targetPosition)}.`;
  const { scenePlace } = point;
  if (!scenePlace) return usual;
  const of = severalWorks ? ` of ${scenePlace.work.title}` : "";
  return `${usual} Yours is at ${percent(scenePlace.position)}${of}.`;
}

/** What a work's places are counted in, as a sentence. */
export function countedInSentence({ countedIn, work }: ScenePlace): string {
  return countedIn === "words"
    ? `Yours is counted in words in ${work.title}.`
    : `Yours is counted in scenes in ${work.title}, because none of its scenes has words yet.`;
}
