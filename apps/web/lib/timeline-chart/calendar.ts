import type { Era, TimelineEvent } from "@loreum/types";
import {
  customDateLabel,
  eraYearToValue,
  formatIsoDate,
  parseIsoDate,
  roundCustomValue,
  shiftLocalDate,
  timelineMode,
  type CalendarLabelConfig,
  type TimelineConfig,
  type TimelineMode,
  type ZeroSide,
} from "@/lib/timeline-dates";

export type { ZeroSide };

/**
 * Positions on the timeline chart. The chart works on one number line per
 * calendar (see lib/timeline-dates): local epoch milliseconds in standard
 * mode and the world's own values in custom mode. This module converts
 * between that line and stored event and era data.
 */

export interface ChartCalendar {
  mode: TimelineMode;
  labels: CalendarLabelConfig;
}

export function chartCalendar(config: TimelineConfig): ChartCalendar {
  return {
    mode: timelineMode(config),
    labels: {
      timelineLabelPrefix: config.timelineLabelPrefix,
      timelineLabelSuffix: config.timelineLabelSuffix,
      timelineBeforeZeroPrefix: config.timelineBeforeZeroPrefix,
      timelineBeforeZeroSuffix: config.timelineBeforeZeroSuffix,
      timelineZeroSide: config.timelineZeroSide,
    },
  };
}

/** Where an event sits: a point (`end` null) or a span from `start` to `end`. */
export interface Placement {
  start: number;
  end: number | null;
}

/** A span from start to end; a span of no length is a point. */
function normalized(start: number, end: number | null): Placement {
  if (end === null || end === start) return { start, end: null };
  return { start: Math.min(start, end), end: Math.max(start, end) };
}

/**
 * An event's position on the chart, or null when it has none in this
 * calendar (a standard-mode date that is not ISO, or a custom-mode event
 * without a value).
 */
export function eventPlacement(
  event: Pick<TimelineEvent, "date" | "endDate" | "dateValue" | "endDateValue">,
  calendar: ChartCalendar,
): Placement | null {
  if (calendar.mode === "custom") {
    if (event.dateValue == null) return null;
    return normalized(event.dateValue, event.endDateValue ?? null);
  }
  const start = parseIsoDate(event.date);
  if (start === null) return null;
  const end = event.endDate ? parseIsoDate(event.endDate) : null;
  return normalized(start, end);
}

/** A chart position as a date label: "Mar 5, 2040", or "19 BBY" in a custom calendar. */
export function formatPosition(value: number, calendar: ChartCalendar): string {
  if (calendar.mode === "custom")
    return customDateLabel(value, calendar.labels);
  return new Date(value).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatPlacement(
  placement: Placement,
  calendar: ChartCalendar,
): string {
  const start = formatPosition(placement.start, calendar);
  return placement.end === null
    ? start
    : `${start} to ${formatPosition(placement.end, calendar)}`;
}

export type EventDatesPatch = Pick<TimelineEvent, "date" | "endDate"> &
  Partial<Pick<TimelineEvent, "dateValue" | "endDateValue">>;

/**
 * The API fields that store a placement. A point clears the end. Custom
 * calendars store values and write the date labels from them; standard
 * calendars store ISO dates and leave the values alone.
 */
export function placementPatch(
  placement: Placement,
  calendar: ChartCalendar,
): EventDatesPatch {
  const { start, end } = placement;
  if (calendar.mode === "custom") {
    return {
      date: customDateLabel(start, calendar.labels),
      dateValue: start,
      endDate: end === null ? null : customDateLabel(end, calendar.labels),
      endDateValue: end,
    };
  }
  return {
    date: formatIsoDate(start),
    endDate: end === null ? null : formatIsoDate(end),
  };
}

/** The era year (2040.5 is about 2 July 2040) a local instant falls in. */
export function valueToEraYear(ms: number): number {
  const year = new Date(ms).getFullYear();
  const start = eraYearToValue(year);
  return year + (ms - start) / (eraYearToValue(year + 1) - start);
}

export interface Range {
  start: number;
  end: number;
}

/** An era's bounds on the chart. */
export function eraRange(
  era: Pick<Era, "startDate" | "endDate">,
  calendar: ChartCalendar,
): Range {
  if (calendar.mode === "custom") {
    return { start: era.startDate, end: era.endDate };
  }
  return {
    start: eraYearToValue(era.startDate),
    end: eraYearToValue(era.endDate),
  };
}

/**
 * An era's bounds grown to contain its events, as the API grows them when an
 * event is saved outside its era (era-calendar.ts, expandEraToContain): to
 * whole years in standard mode and exactly in custom mode. The chart uses it
 * to show the growth while an event is dragged.
 */
export function stretchedEraRange(
  era: Pick<Era, "startDate" | "endDate">,
  placements: Placement[],
  calendar: ChartCalendar,
): Range {
  let start = era.startDate;
  let end = era.endDate;
  for (const placement of placements) {
    const last = placement.end ?? placement.start;
    if (calendar.mode === "custom") {
      start = Math.min(start, placement.start);
      end = Math.max(end, last);
    } else {
      const first = valueToEraYear(placement.start);
      const final = valueToEraYear(last);
      if (first < start) start = Math.floor(first);
      if (final > end) end = Math.ceil(final);
    }
  }
  return eraRange({ startDate: start, endDate: end }, calendar);
}

/**
 * How finely a drag moves a date. Custom calendars move by whole values, or
 * tenths for finer steps. Standard calendars move by whole calendar units, so
 * a date keeps its day of the month.
 */
export type SnapUnit = "whole" | "tenth" | "year" | "month" | "day";

const DAY_MS = 86_400_000;
const YEAR_MS = DAY_MS * 365.2425;
const MONTH_MS = YEAR_MS / 12;

/**
 * The unit a drag snaps to. Standard calendars use years while the chart
 * shows more than three years, months down to three months, and days below
 * that. `finer` (the Alt key) takes the next smaller unit.
 */
export function snapUnit(
  calendar: ChartCalendar,
  visibleSpan: number,
  finer: boolean,
): SnapUnit {
  if (calendar.mode === "custom") return finer ? "tenth" : "whole";
  const unit: SnapUnit =
    visibleSpan > YEAR_MS * 3
      ? "year"
      : visibleSpan > MONTH_MS * 3
        ? "month"
        : "day";
  if (!finer) return unit;
  return unit === "year" ? "month" : "day";
}

function roundTenths(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * A dragged distance (chart units) as an amount of snap units: whole years,
 * months, or days in standard mode, and whole values or tenths in custom
 * mode. Never -0, so a drag back to its start reads as no move.
 */
export function snapAmount(distance: number, unit: SnapUnit): number {
  const amount =
    unit === "whole"
      ? Math.round(distance)
      : unit === "tenth"
        ? roundTenths(distance)
        : Math.round(
            distance /
              (unit === "year"
                ? YEAR_MS
                : unit === "month"
                  ? MONTH_MS
                  : DAY_MS),
          );
  return amount || 0;
}

/**
 * Moves a position by a dragged distance, rounded to whole snap units. In
 * standard mode the date moves by calendar units (see shiftLocalDate), so
 * 31 January moved by a month is the end of February.
 */
export function shiftPosition(
  value: number,
  distance: number,
  unit: SnapUnit,
): number {
  const amount = snapAmount(distance, unit);
  switch (unit) {
    case "whole":
      // A fractional value can pick up noise (0.57 + 1 is 1.5699999999999998).
      return roundCustomValue(value + amount);
    case "tenth":
      return roundTenths(value + amount);
    default:
      return shiftLocalDate(value, amount, unit);
  }
}

/**
 * The position a click at `value` stands for: the nearest whole value (or
 * tenth) in custom mode, and the start of the year, month, or day under the
 * pointer in standard mode.
 */
export function snapPosition(value: number, unit: SnapUnit): number {
  switch (unit) {
    case "whole":
      return Math.round(value);
    case "tenth":
      return roundTenths(value);
    default: {
      const date = new Date(value);
      const year = date.getFullYear();
      const month = unit === "year" ? 0 : date.getMonth();
      const day = unit === "day" ? date.getDate() : 1;
      const snapped = new Date(0);
      snapped.setFullYear(year, month, day);
      snapped.setHours(0, 0, 0, 0);
      return snapped.getTime();
    }
  }
}

/**
 * A point made into a span (one year long, or one value in custom mode), or
 * a span made into a point at its start.
 */
export function withKind(
  placement: Placement,
  kind: "point" | "span",
  calendar: ChartCalendar,
): Placement {
  if (kind === "point") return { start: placement.start, end: null };
  if (placement.end !== null) return placement;
  const end =
    calendar.mode === "custom"
      ? placement.start + 1
      : shiftLocalDate(placement.start, 1, "year");
  return { start: placement.start, end };
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** Whole calendar months from one local date to a later one. */
function monthsBetween(startMs: number, endMs: number): number {
  const start = new Date(startMs);
  const end = new Date(endMs);
  const months =
    (end.getFullYear() - start.getFullYear()) * 12 +
    (end.getMonth() - start.getMonth());
  return end.getDate() < start.getDate() ? months - 1 : months;
}

/**
 * How long a span lasts, e.g. "Lasts 4 years"; null for a point. Custom
 * calendars count their values as years. Standard calendars use days below
 * two months, months below two years (or whole years), and years after that,
 * to one decimal place.
 */
export function durationLabel(
  placement: Placement,
  calendar: ChartCalendar,
): string | null {
  const { start, end } = placement;
  if (end === null) return null;
  if (calendar.mode === "custom") {
    return `Lasts ${plural(roundTenths(end - start), "year")}`;
  }
  const days = Math.round((end - start) / DAY_MS);
  const months = monthsBetween(start, end);
  if (months < 2) return `Lasts ${plural(days, "day")}`;
  if (months % 12 === 0) return `Lasts ${plural(months / 12, "year")}`;
  if (months < 24) return `Lasts ${plural(months, "month")}`;
  return `Lasts ${plural(roundTenths(months / 12), "year")}`;
}

/** A custom-calendar value as people write it: a count of years and a side of zero. */
export interface SidedValue {
  /** The value's distance from zero, never negative. */
  magnitude: number;
  side: ZeroSide;
}

/** Whether the calendar labels values before zero differently ("19 BBY"). */
export function hasBeforeZeroLabels(calendar: ChartCalendar): boolean {
  return (
    calendar.mode === "custom" &&
    (calendar.labels.timelineBeforeZeroPrefix != null ||
      calendar.labels.timelineBeforeZeroSuffix != null)
  );
}

/**
 * How far from 0 a value sits to be in year 0 on the side of zero that the
 * calendar's zero side does not name: -0.01 is "0 BBY" in a world whose zero
 * is labeled "0 ABY". The API uses the same offset (era-calendar.ts).
 */
export const YEAR_ZERO_OFFSET = 0.01;

/**
 * Splits a signed value into a distance from zero and a side, so -22 is 22
 * before zero. Zero itself is on the calendar's zero side, as its label is
 * ("0 BBY" or "0 ABY"); the offset that reaches year 0 on the other side
 * reads as a distance of 0.
 */
export function toSidedValue(
  value: number,
  calendar: ChartCalendar,
): SidedValue {
  const zeroSide = calendar.labels.timelineZeroSide;
  if (value === 0) return { magnitude: 0, side: zeroSide };
  const side: ZeroSide = value < 0 ? "before" : "after";
  const otherZero = side !== zeroSide && Math.abs(value) === YEAR_ZERO_OFFSET;
  return { magnitude: otherZero ? 0 : Math.abs(value), side };
}

/**
 * The signed value for a distance from zero and a side; the inverse of
 * `toSidedValue`. A distance of 0 on the side the calendar does not put zero
 * on is the offset from zero that reaches year 0 on that side.
 */
export function fromSidedValue(
  { magnitude, side }: SidedValue,
  calendar: ChartCalendar,
): number {
  const distance = Math.abs(magnitude);
  if (distance === 0) {
    if (side === calendar.labels.timelineZeroSide) return 0;
    return side === "before" ? -YEAR_ZERO_OFFSET : YEAR_ZERO_OFFSET;
  }
  return side === "before" ? -distance : distance;
}

/**
 * The words that name a side of zero in a calendar's labels, such as "BBY"
 * and "ABY": the side's prefix and suffix without spaces.
 */
export function zeroSideLabel(side: ZeroSide, calendar: ChartCalendar): string {
  const { labels } = calendar;
  const text =
    side === "before"
      ? `${labels.timelineBeforeZeroPrefix ?? ""} ${labels.timelineBeforeZeroSuffix ?? ""}`
      : `${labels.timelineLabelPrefix ?? ""} ${labels.timelineLabelSuffix ?? ""}`;
  const words = text.trim().replace(/\s+/g, " ");
  return words || (side === "before" ? "Before zero" : "From zero");
}
