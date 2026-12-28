import {
  endDateOf,
  placementOf,
  shiftDate,
  startDateOf,
  type ChartCalendar,
  type Placement,
  type SnapUnit,
} from "./calendar";
import type { WorldDate } from "@/lib/world-dates";

/**
 * What a drag on the chart takes hold of: the event's body (moves it in
 * time), its start, or its end. A point has no start handle; dragging its
 * end makes it a span.
 */
export type DragHandle = "move" | "start" | "end";

/**
 * The placement after dragging `handle` by `distance` (chart units), snapped
 * to whole `unit`s. Moving keeps a span's length in calendar units. An edge
 * dragged onto or past the other edge makes the event a point there, so
 * dragging a span's end back onto its start turns it into a point.
 */
export function dragPlacement(
  original: Placement,
  handle: DragHandle,
  distance: number,
  unit: SnapUnit,
  calendar: ChartCalendar,
): Placement {
  const start = startDateOf(original);
  const end = endDateOf(original);
  const shift = (date: WorldDate) => shiftDate(date, distance, unit, calendar);
  switch (handle) {
    case "move":
      return placementOf(shift(start), end && shift(end));
    case "start": {
      if (end === null) return placementOf(shift(start), null);
      const moved = shift(start);
      return moved.value >= end.value
        ? placementOf(end, null)
        : placementOf(moved, end);
    }
    case "end": {
      const moved = shift(end ?? start);
      return moved.value <= start.value
        ? placementOf(start, null)
        : placementOf(start, moved);
    }
  }
}

export function samePlacement(a: Placement, b: Placement): boolean {
  return (
    a.start === b.start &&
    a.end === b.end &&
    (a.startWritten ?? null) === (b.startWritten ?? null) &&
    (a.endWritten ?? null) === (b.endWritten ?? null)
  );
}
