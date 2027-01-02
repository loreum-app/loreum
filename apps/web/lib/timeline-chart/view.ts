import { customDateLabel, shiftLocalDate } from "@/lib/timeline-dates";
import {
  dateAt,
  dateLabel,
  dayAt,
  nextUnitStart,
  unitsInYear,
  type DateUnit,
} from "@/lib/world-dates";
import { chartEdges, type ChartCalendar, type Range } from "./calendar";

/**
 * The visible window of the chart, and the scale that maps it onto pixels.
 * The chart never scrolls through time natively: every part draws from one
 * `View`, a [start, end] window on the chart's number line.
 */

export type View = Range;

const DAY_MS = 86_400_000;
const YEAR_MS = DAY_MS * 365.2425;

/** The narrowest window: a year and a half of values, or two weeks of dates. */
export function minimumSpan(calendar: ChartCalendar): number {
  if (calendar.mode === "standard") return DAY_MS * 14;
  return calendar.months
    ? Math.min(14 / unitsInYear("day", calendar.months), 1.5)
    : 1.5;
}

/**
 * The span the chart can show: everything in `extents`, with a margin of a
 * twentieth on each side (at least two years, or two values), as far as the
 * chart reaches. With nothing to show it is a window around `fallback`.
 */
export function timelineDomain(
  extents: Range[],
  calendar: ChartCalendar,
  fallback: number,
): Range {
  const unit = calendar.mode === "custom" ? 1 : YEAR_MS;
  if (extents.length === 0) {
    return { start: fallback - unit * 10, end: fallback + unit * 10 };
  }
  const start = Math.min(...extents.map((extent) => extent.start));
  const end = Math.max(...extents.map((extent) => extent.end));
  const margin = Math.max((end - start) * 0.05, unit * 2);
  const edges = chartEdges(calendar);
  return {
    start: Math.max(start - margin, edges.start),
    end: Math.min(end + margin, edges.end),
  };
}

/**
 * Keeps a window inside what the chart can show: no narrower than the
 * minimum span, no wider than the domain plus 15%, and no more than a
 * quarter of its own width past either end of the domain or past the edge of
 * the chart.
 */
export function clampView(
  view: View,
  domain: Range,
  calendar: ChartCalendar,
): View {
  const domainSpan = domain.end - domain.start;
  const edges = chartEdges(calendar);
  const span = Math.min(
    Math.max(view.end - view.start, minimumSpan(calendar)),
    domainSpan * 1.15,
    edges.end - edges.start,
  );
  const low = Math.max(domain.start - span * 0.25, edges.start);
  const high = Math.min(domain.end + span * 0.25, edges.end);
  let center = (view.start + view.end) / 2;
  if (span >= high - low) {
    center = Math.min(
      Math.max((domain.start + domain.end) / 2, edges.start + span / 2),
      edges.end - span / 2,
    );
  } else {
    center = Math.min(Math.max(center, low + span / 2), high - span / 2);
  }
  return { start: center - span / 2, end: center + span / 2 };
}

/** Scales the window by `factor` (below 1 zooms in) keeping `anchor` in place. */
export function zoomAround(view: View, factor: number, anchor: number): View {
  return {
    start: anchor - (anchor - view.start) * factor,
    end: anchor + (view.end - anchor) * factor,
  };
}

export function panBy(view: View, distance: number): View {
  return { start: view.start + distance, end: view.end + distance };
}

/** A window that shows a range with 8% of padding on each side. */
export function fitView(range: Range, calendar: ChartCalendar): View {
  const pad = Math.max(
    (range.end - range.start) * 0.08,
    minimumSpan(calendar) / 2,
  );
  return { start: range.start - pad, end: range.end + pad };
}

/** The horizontal pixel of a position in a chart `width` pixels wide. */
export function xOf(value: number, view: View, width: number): number {
  return ((value - view.start) / (view.end - view.start)) * width;
}

/** The position at a horizontal pixel; the inverse of `xOf`. */
export function valueAt(x: number, view: View, width: number): number {
  return view.start + (x / width) * (view.end - view.start);
}

export interface Tick {
  value: number;
  label: string;
  /** The custom calendar's zero, drawn as a dashed line. */
  zero: boolean;
}

/** Ticks this far apart at least, so their labels never overlap. */
const MIN_TICK_SPACING = 72;

type CalendarStep = { unit: "day" | "month" | "year"; count: number };

const CALENDAR_STEPS: CalendarStep[] = [
  { unit: "day", count: 1 },
  { unit: "day", count: 7 },
  { unit: "month", count: 1 },
  { unit: "month", count: 3 },
  { unit: "month", count: 6 },
];

function approximateMs(step: CalendarStep): number {
  if (step.unit === "day") return step.count * DAY_MS;
  if (step.unit === "month") return (step.count * YEAR_MS) / 12;
  return step.count * YEAR_MS;
}

/** 1, 2, 5, 10, 20, 50, ... the first of them at least `minimum`. */
function niceStep(minimum: number): number {
  let magnitude = 1;
  for (;;) {
    for (const factor of [1, 2, 5]) {
      if (factor * magnitude >= minimum) return factor * magnitude;
    }
    magnitude *= 10;
  }
}

function localDay(year: number, month: number, day: number): number {
  const date = new Date(0);
  date.setFullYear(year, month, day);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * A boundary of `step` with none between it and an instant, aligned to the
 * calendar: the first year after the instant, because the one before it can be
 * past the edge of the chart, and the last month, week, or day before it.
 */
function boundaryNear(ms: number, step: CalendarStep): number {
  const date = new Date(ms);
  const year = date.getFullYear();
  if (step.unit === "year") {
    return localDay(Math.ceil(year / step.count) * step.count, 0, 1);
  }
  if (step.unit === "month") {
    const month = Math.floor(date.getMonth() / step.count) * step.count;
    return localDay(year, month, 1);
  }
  if (step.count === 7) {
    // Weeks start on Monday.
    const weekday = (date.getDay() + 6) % 7;
    return localDay(year, date.getMonth(), date.getDate() - weekday);
  }
  return localDay(year, date.getMonth(), date.getDate());
}

function calendarTickLabel(ms: number, step: CalendarStep): string {
  const date = new Date(ms);
  if (step.unit === "year") return String(date.getFullYear());
  if (step.unit === "month") {
    return date.toLocaleDateString("en-US", {
      month: "short",
      year: "numeric",
    });
  }
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Room for the name of a month and its year, or of a day and its month. */
const WORLD_TICK_SPACING = 132;

/**
 * Ticks inside the years of a world's own calendar: every day, a few days of
 * each month, or every month. Null when the window is too wide for them, and
 * years are the closest readable step.
 */
function worldTicks(
  view: View,
  width: number,
  calendar: ChartCalendar,
): Tick[] | null {
  if (!calendar.months) return null;
  const span = view.end - view.start;
  const step = (span * WORLD_TICK_SPACING) / Math.max(width, 1);
  const perDay = 1 / unitsInYear("day", calendar.months);
  const perMonth = 1 / unitsInYear("month", calendar.months);
  const days = niceStep(step / perDay);
  // More than a third of a month apart, the first days of months are closer
  // to even than days counted from each of them.
  const unit: DateUnit | null =
    days * perDay <= perMonth / 3 ? "day" : step <= perMonth ? "month" : null;
  if (!unit || !dayAt(view.start, calendar) || !dayAt(view.end, calendar)) {
    return null;
  }
  const ticks: Tick[] = [];
  let value = dateAt(view.start, unit, calendar).value;
  while (value <= view.end) {
    const day = dayAt(value, calendar)!;
    // Day 31 would crowd the first of the next month.
    const shown =
      unit === "month" || (day.day - 1) % days === 0 || day.day === 1;
    if (value >= view.start && shown && !crowded(ticks, value, step)) {
      ticks.push({
        value,
        label: dateLabel(dateAt(value, unit, calendar), calendar),
        zero: value === 0,
      });
    }
    value = nextUnitStart(value, 1, unit, calendar);
  }
  return ticks;
}

function crowded(ticks: Tick[], value: number, step: number): boolean {
  const last = ticks.at(-1);
  // A little under a step still leaves room for the label.
  return !!last && value - last.value < step * 0.8;
}

/**
 * Axis ticks for a window `width` pixels wide, as far apart as the closest
 * readable step allows: 1, 2, 5, 10, ... values in custom calendars, with
 * days and months below a year when the calendar has them, and days, weeks,
 * months, quarters, half years, or 1, 2, 5, 10, ... years in standard
 * calendars, aligned to the calendar.
 */
export function axisTicks(
  view: View,
  width: number,
  calendar: ChartCalendar,
): Tick[] {
  const span = view.end - view.start;
  const minimumStep = (span * MIN_TICK_SPACING) / Math.max(width, 1);
  const ticks: Tick[] = [];

  if (calendar.mode === "custom") {
    const inYears = worldTicks(view, width, calendar);
    if (inYears) return inYears;
    const step = niceStep(minimumStep);
    for (
      let value = Math.ceil(view.start / step) * step;
      value <= view.end;
      value += step
    ) {
      ticks.push({
        value,
        label: customDateLabel(value, calendar.labels),
        zero: value === 0,
      });
    }
    return ticks;
  }

  const step: CalendarStep = CALENDAR_STEPS.find(
    (candidate) => approximateMs(candidate) >= minimumStep,
  ) ?? { unit: "year", count: niceStep(minimumStep / YEAR_MS) };
  const advance = (ms: number) =>
    step.unit === "day"
      ? shiftLocalDate(ms, step.count, "day")
      : shiftLocalDate(
          ms,
          step.unit === "year" ? step.count * 12 : step.count,
          "month",
        );
  for (
    let ms = boundaryNear(view.start, step);
    ms <= view.end;
    ms = advance(ms)
  ) {
    if (ms >= view.start) {
      ticks.push({
        value: ms,
        label: calendarTickLabel(ms, step),
        zero: false,
      });
    }
  }
  return ticks;
}
