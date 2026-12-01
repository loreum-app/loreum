import type { Era, TimelineEvent } from "@loreum/types";
import type { GanttEra, GanttEvent, TimelineRange } from "./gantt-types";
import { formatDisplayDate } from "./gantt-utils";
import {
  customDateLabel,
  eraYearToValue,
  formatIsoDate,
  parseIsoDate,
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
 * The API update for a bar dragged on the chart. `change` holds the edges the
 * drag moved, in chart values: both for a move, one for a resize.
 *
 * A single-point event stays a point when moved. Resizing one turns it into a
 * span between its old date and the dragged edge. Custom values are rounded
 * to whole numbers, as clicks on the chart are, and their labels rewritten.
 */
export function eventDatePatch(
  event: TimelineEvent,
  change: { start?: number; end?: number },
  config: TimelineConfig,
): EventDatePatch {
  const standard = timelineMode(config) === "standard";
  const isPoint = standard ? !event.endDate : event.endDateValue == null;
  const oldStart = standard ? parseIsoDate(event.date) : event.dateValue;

  const { start } = change;
  let { end } = change;
  if (isPoint && start !== undefined) {
    // A move keeps the point a point; dragging its start edge makes a span
    // that ends at its old date. Dragging its end edge needs no change here.
    end = end !== undefined ? undefined : (oldStart ?? undefined);
  }

  const patch: EventDatePatch = {};
  if (standard) {
    if (start !== undefined) patch.date = formatIsoDate(start);
    if (end !== undefined) patch.endDate = formatIsoDate(end);
    return patch;
  }
  if (start !== undefined) {
    patch.dateValue = Math.round(start);
    patch.date = customDateLabel(patch.dateValue, config);
  }
  if (end !== undefined) {
    patch.endDateValue = Math.round(end);
    patch.endDate = customDateLabel(patch.endDateValue, config);
  }
  return patch;
}
