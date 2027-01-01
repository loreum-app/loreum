import { readIso, readWritten } from "@loreum/references";
import type {
  EntityNameBoundInput,
  GalaxyCalendar,
  MapRegionShape,
  TimelineEvent,
} from "@loreum/types";
import {
  customDateLabel,
  eventStart,
  formatIsoDate,
  parseIsoDate,
} from "@/lib/timeline-dates";
import { unitOfStep } from "@/lib/story-steps";
import { chartCalendar, eventPlacement } from "@/lib/timeline-chart/calendar";
import { dateAt, dateLabel, placedDate } from "@/lib/world-dates";
import { shapePosition, type ShapeStart } from "./region-shapes";
import { chartValueAt, formatMapTime, positionOf } from "./time";

/*
 * When a region's borders change: at a timeline event or on a date, placed
 * where the API will place it.
 */

type StartEvent = Pick<
  TimelineEvent,
  | "id"
  | "name"
  | "date"
  | "dateValue"
  | "endDate"
  | "endDateValue"
  | "dateWritten"
  | "endDateWritten"
>;

const NO_DATE = { date: null, dateValue: null, dateWritten: null };
const NO_EVENT = {
  eventId: null,
  eventName: null,
  eventDate: null,
  eventDateWritten: null,
};

/** A start at an event or a date, or null when the calendar can't place it. */
export function placedStart(
  input: EntityNameBoundInput,
  events: readonly StartEvent[],
  calendar: GalaxyCalendar,
): ShapeStart | null {
  const mode = calendar.timelineMode;
  if (input.eventId) {
    const event = events.find(({ id }) => id === input.eventId);
    const placement = event && eventPlacement(event, chartCalendar(calendar));
    if (!placement) return null;
    return {
      at: positionOf(placement.start, mode),
      start: {
        eventId: event.id,
        eventName: event.name,
        eventDate: event.date,
        eventDateWritten: placement.startWritten ?? null,
        ...NO_DATE,
        needsEvent: false,
      },
    };
  }
  if (input.dateWritten) return writtenStart(input.dateWritten, calendar);
  if (mode === "custom") {
    const value = input.dateValue;
    if (value == null || !Number.isFinite(value)) return null;
    return {
      at: value,
      start: {
        ...NO_EVENT,
        date: customDateLabel(value, calendar),
        dateValue: value,
        dateWritten: null,
        needsEvent: false,
      },
    };
  }
  const day = input.date ? parseIsoDate(input.date) : null;
  if (day === null) return null;
  return {
    at: positionOf(day, mode),
    start: {
      ...NO_EVENT,
      date: formatIsoDate(day),
      dateValue: null,
      dateWritten: null,
      needsEvent: false,
    },
  };
}

/** A start on a date as its author wrote it: "1182/m11" or "2040-03". */
function writtenStart(
  text: string,
  calendar: GalaxyCalendar,
): ShapeStart | null {
  const dates = chartCalendar(calendar);
  const written =
    dates.mode === "standard"
      ? readIso(text)
      : dates.months && readWritten(dates.months, text);
  if (!written) return null;
  const date = placedDate(written, dates);
  const custom = dates.mode === "custom";
  return {
    at: positionOf(date.value, dates.mode),
    start: {
      ...NO_EVENT,
      date: custom ? dateLabel(date, dates) : formatIsoDate(date.value),
      dateValue: custom ? date.value : null,
      dateWritten: date.written,
      needsEvent: false,
    },
  };
}

/**
 * The start for a change made at the slider: the nearest event within half a
 * step, since the slider stops only on whole steps, or else the slider's date.
 */
export function startAtSlider(
  at: number,
  step: number,
  events: readonly StartEvent[],
  calendar: GalaxyCalendar,
): ShapeStart {
  const mode = calendar.timelineMode;
  let nearest: { id: string; distance: number } | null = null;
  for (const event of events) {
    const start = eventStart(event, mode);
    if (start === null) continue;
    const distance = Math.abs(positionOf(start, mode) - at);
    if (distance <= step / 2 && (!nearest || distance < nearest.distance)) {
      nearest = { id: event.id, distance };
    }
  }
  const dates = chartCalendar(calendar);
  const unit = unitOfStep(step, calendar) ?? "year";
  const value = chartValueAt(at, mode);
  return placedStart(
    nearest
      ? { eventId: nearest.id }
      : mode === "custom"
        ? dates.months
          ? { dateWritten: dateAt(value, unit, dates).written }
          : { dateValue: value }
        : { date: formatIsoDate(value) },
    events,
    calendar,
  )!;
}

/** A start as a sentence names it: an event's name, or a date. */
export function startName(
  shape: Pick<MapRegionShape, "start" | "at">,
  calendar: GalaxyCalendar,
): string {
  if (shape.start === null) return "the start";
  return (
    shape.start.eventName ?? startDate(shape, calendar) ?? "an unknown time"
  );
}

/** The date a start falls on, null for the start of the timeline. */
export function startDate(
  { start, at }: Pick<MapRegionShape, "start" | "at">,
  calendar: GalaxyCalendar,
): string | null {
  if (at !== null && start !== null) {
    return formatMapTime(
      at,
      calendar,
      start.eventId ? start.eventDateWritten : start.dateWritten,
    );
  }
  return start?.eventDate ?? start?.date ?? null;
}

/**
 * The slider's range while a writer edits a region: wide enough to reach every
 * shape, and a time before the first change. It grows by whole steps, so the
 * slider's other stops stay where they were.
 */
export function rangeForShapes(
  range: { start: number; end: number } | null,
  shapes: readonly MapRegionShape[],
  step: number,
): { start: number; end: number } | null {
  const placed = shapes.flatMap((shape) => {
    const position = shapePosition(shape);
    return position === null || position === Number.NEGATIVE_INFINITY
      ? []
      : [position];
  });
  if (placed.length === 0) return range;
  const first = Math.min(...placed);
  const last = Math.max(...placed);
  const base = range ?? { start: first, end: first };
  const early = Math.max(0, Math.floor((base.start - first) / step) + 1);
  const late = Math.max(0, Math.ceil((last - base.end) / step));
  return { start: base.start - early * step, end: base.end + late * step };
}
