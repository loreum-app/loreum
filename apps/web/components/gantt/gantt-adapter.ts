import type { Era, TimelineEvent } from "@loreum/types";
import type {
  ColumnShift,
  DragMode,
  GanttEra,
  GanttEvent,
  TimelineRange,
} from "./gantt-types";
import { formatDisplayDate } from "./gantt-utils";
import {
  customDateLabel,
  eraYearToValue,
  formatIsoDate,
  parseIsoDate,
  shiftLocalDate,
  timelineMode,
  type TimelineConfig,
} from "@/lib/timeline-dates";

/**
 * Converts between stored timeline data and chart values. The chart works in
 * one number line per mode: local epoch milliseconds in standard mode, the
 * project's own values in custom mode (see lib/timeline-dates).
 */

const DAY_MS = 86_400_000;

/** Color for eras saved without one. */
export const DEFAULT_ERA_COLOR = "var(--muted-foreground)";

/**
 * The span the chart shows. Custom mode uses the configured start and end.
 * Standard mode covers every event and era, and the configured years when
 * both are set; without configured years it adds a margin of a tenth of the
 * span on each side.
 */
export function buildRange(
  config: TimelineConfig,
  events: TimelineEvent[],
  eras: Era[],
): TimelineRange {
  if (timelineMode(config) === "custom") {
    return {
      mode: "custom",
      min: config.timelineStart ?? 0,
      max: config.timelineEnd ?? 0,
      prefix: config.timelineLabelPrefix ?? undefined,
      suffix: config.timelineLabelSuffix ?? undefined,
    };
  }

  const points: number[] = [];
  for (const event of events) {
    const start = parseIsoDate(event.date);
    if (start !== null) points.push(start);
    const end = event.endDate ? parseIsoDate(event.endDate) : null;
    if (end !== null) points.push(end);
  }
  for (const era of eras) {
    points.push(eraYearToValue(era.startDate), eraYearToValue(era.endDate));
  }

  const bounded = config.timelineStart != null && config.timelineEnd != null;
  if (bounded) {
    points.push(
      eraYearToValue(config.timelineStart!),
      // The latest year is included, so the range runs to the end of it.
      eraYearToValue(config.timelineEnd! + 1),
    );
  }

  if (points.length === 0) {
    const now = Date.now();
    return {
      mode: "standard",
      min: now - DAY_MS * 365,
      max: now + DAY_MS * 365,
    };
  }

  const min = Math.min(...points);
  const max = Math.max(...points);
  const margin = bounded ? 0 : (max - min || DAY_MS * 30) * 0.1;
  return { mode: "standard", min: min - margin, max: max + margin };
}

/**
 * An event as a chart bar, or null when it has no position in this mode. A
 * single-point event is drawn one day (standard) or one unit (custom) wide.
 */
export function toGanttEvent(
  event: TimelineEvent,
  config: TimelineConfig,
  range: TimelineRange,
  eraColors: Map<string, string>,
): GanttEvent | null {
  let start: number;
  let end: number;

  if (timelineMode(config) === "standard") {
    const parsed = parseIsoDate(event.date);
    if (parsed === null) return null;
    start = parsed;
    const parsedEnd = event.endDate ? parseIsoDate(event.endDate) : null;
    end = parsedEnd ?? start + DAY_MS;
  } else {
    if (event.dateValue == null) return null;
    start = event.dateValue;
    end = event.endDateValue ?? start + 1;
  }

  const eraId = event.eraId ?? event.era?.id ?? undefined;
  return {
    id: event.id,
    name: event.name,
    start,
    end: Math.max(start, end),
    displayStart: formatDisplayDate(start, range),
    displayEnd: formatDisplayDate(end, range),
    significance: event.significance,
    eraId,
    eraColor: eraId ? eraColors.get(eraId) : undefined,
  };
}

export function toGanttEra(era: Era, config: TimelineConfig): GanttEra {
  const standard = timelineMode(config) === "standard";
  return {
    id: era.id,
    name: era.name,
    start: standard ? eraYearToValue(era.startDate) : era.startDate,
    end: standard ? eraYearToValue(era.endDate) : era.endDate,
    color: era.color || DEFAULT_ERA_COLOR,
  };
}

export type EventDatePatch = Partial<
  Pick<TimelineEvent, "date" | "dateValue" | "endDate" | "endDateValue">
>;

/**
 * The API update for a bar dragged on the chart. A move shifts both dates; a
 * resize shifts only the dragged edge. Dates move by whole calendar units in
 * standard mode, so they keep their day of the month, and by values in custom
 * mode, where the date labels are rewritten.
 *
 * A single-point event stays a point when moved. Dragging one of its edges
 * makes it a span from its old date to where the edge was dragged. A resize
 * never lets an edge pass the other one.
 */
export function eventDatePatch(
  event: TimelineEvent,
  drag: { mode: DragMode; shift: Pick<ColumnShift, "amount" | "unit"> },
  config: TimelineConfig,
): EventDatePatch {
  const { mode, shift } = drag;
  const standard = timelineMode(config) === "standard";

  let start: number | null;
  let end: number | null;
  let move: (value: number) => number;
  if (standard) {
    start = parseIsoDate(event.date);
    end = event.endDate ? parseIsoDate(event.endDate) : null;
    const unit = shift.unit === "value" ? "day" : shift.unit;
    move = (ms) => shiftLocalDate(ms, shift.amount, unit);
  } else {
    start = event.dateValue ?? null;
    end = event.endDateValue ?? null;
    move = (value) => value + shift.amount;
  }
  if (start === null) return {};

  let newStart: number | undefined;
  let newEnd: number | undefined;
  switch (mode) {
    case "move":
      newStart = move(start);
      if (end !== null) newEnd = move(end);
      break;
    case "resize-start":
      newStart = Math.min(move(start), end ?? start);
      if (end === null) newEnd = start;
      break;
    case "resize-end":
      newEnd = Math.max(move(end ?? start), start);
      break;
  }

  const patch: EventDatePatch = {};
  if (standard) {
    if (newStart !== undefined) patch.date = formatIsoDate(newStart);
    if (newEnd !== undefined) patch.endDate = formatIsoDate(newEnd);
    return patch;
  }
  if (newStart !== undefined) {
    patch.dateValue = newStart;
    patch.date = customDateLabel(newStart, config);
  }
  if (newEnd !== undefined) {
    patch.endDateValue = newEnd;
    // A span moved as a whole keeps no end label if it had none.
    if (mode !== "move" || event.endDate) {
      patch.endDate = customDateLabel(newEnd, config);
    }
  }
  return patch;
}
