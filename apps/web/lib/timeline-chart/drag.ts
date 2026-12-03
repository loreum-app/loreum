import { shiftPosition, type Placement, type SnapUnit } from "./calendar";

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
): Placement {
  const { start, end } = original;
  const shift = (value: number) => shiftPosition(value, distance, unit);
  switch (handle) {
    case "move":
      return { start: shift(start), end: end === null ? null : shift(end) };
    case "start": {
      if (end === null) return { start: shift(start), end: null };
      const moved = shift(start);
      return moved >= end ? { start: end, end: null } : { start: moved, end };
    }
    case "end": {
      const moved = shift(end ?? start);
      return moved <= start ? { start, end: null } : { start, end: moved };
    }
  }
}

export function samePlacement(a: Placement, b: Placement): boolean {
  return a.start === b.start && a.end === b.end;
}
