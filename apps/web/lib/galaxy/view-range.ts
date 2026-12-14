/*
 * The range the relationship map's time slider shows, such as 40 BBY to
 * 35 ABY, so events far outside it fall off the ends instead of squashing
 * the rest. In timeline positions: era years in standard calendars, values
 * in custom ones.
 *
 * Which range opens: a reader's own choice in this browser (a range, or
 * "all" for the whole timeline), then the world owner's default, then the
 * whole timeline.
 */

export interface MapRange {
  start: number;
  end: number;
}

/** A reader's choice: a range, or the whole timeline. */
export type ReaderMapRange = MapRange | "all";

const storageKey = (worldSlug: string) => `loreum:map-range:${worldSlug}`;

function isRange(value: unknown): value is MapRange {
  if (value === null || typeof value !== "object") return false;
  const { start, end } = value as Partial<MapRange>;
  return (
    typeof start === "number" &&
    typeof end === "number" &&
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start < end
  );
}

/** The reader's choice for a world in this browser, or null for none. */
export function readReaderMapRange(worldSlug: string): ReaderMapRange | null {
  try {
    const raw = window.localStorage.getItem(storageKey(worldSlug));
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    return value === "all" || isRange(value) ? value : null;
  } catch {
    return null;
  }
}

/** Keeps the reader's choice for a world in this browser. */
export function writeReaderMapRange(worldSlug: string, choice: ReaderMapRange) {
  try {
    window.localStorage.setItem(storageKey(worldSlug), JSON.stringify(choice));
  } catch {
    // Storage can be full or blocked; the choice then lasts for the visit.
  }
}

/**
 * The part of `range` inside the timeline, or null when either is missing or
 * they don't overlap. A stored range can outlast the timeline it was chosen
 * on, after events are moved or deleted.
 */
export function withinTimeline(
  range: MapRange | null,
  timeline: MapRange | null,
): MapRange | null {
  if (!range || !timeline) return null;
  const start = Math.max(range.start, timeline.start);
  const end = Math.min(range.end, timeline.end);
  return start < end ? { start, end } : null;
}

/**
 * The range the slider opens at, or null for the whole timeline: the
 * reader's choice, then the owner's default, each fitted to the timeline.
 * A choice that misses the timeline entirely opens the whole timeline.
 */
export function openingMapRange(
  reader: ReaderMapRange | null,
  ownerDefault: MapRange | null,
  timeline: MapRange | null,
): MapRange | null {
  if (reader === "all") return null;
  const chosen = reader ?? (isRange(ownerDefault) ? ownerDefault : null);
  return withinTimeline(chosen, timeline);
}
