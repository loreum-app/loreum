import type { Era, TimelineEvent } from "@loreum/types";
import {
  cutToChart,
  eraYearToValue,
  formatIsoDate,
  isOnChart,
  parseIsoDate,
  timelineMode,
  type TimelineConfig,
  type ZeroSide,
} from "@/lib/timeline-dates";
import {
  dateAt,
  dateLabel,
  dayAt,
  daysBetween,
  lastPosition,
  shiftedDate,
  unitFor,
  unitsInYear,
  writtenDate,
  type DateCalendar,
  type DateUnit,
  type WorldDate,
} from "@/lib/world-dates";

export type { ZeroSide };

/**
 * Positions on the timeline chart. The chart works on one number line per
 * calendar (see lib/timeline-dates): local epoch milliseconds in standard
 * mode and the world's own values in custom mode. This module converts
 * between that line and stored event and era data.
 */

export type ChartCalendar = DateCalendar;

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
    months: config.timelineCalendar ?? null,
  };
}

/** Where an event sits: a point (`end` null) or a span from `start` to `end`. */
export interface Placement {
  start: number;
  end: number | null;
  /** What the author wrote, for a date that names a month, a season, or a year. */
  startWritten?: string | null;
  endWritten?: string | null;
}

export function startDateOf(placement: Placement): WorldDate {
  return { value: placement.start, written: placement.startWritten ?? null };
}

export function endDateOf(placement: Placement): WorldDate | null {
  return placement.end === null
    ? null
    : { value: placement.end, written: placement.endWritten ?? null };
}

/** A placement from its two dates; a date that is a plain position adds nothing. */
export function placementOf(
  start: WorldDate,
  end: WorldDate | null,
): Placement {
  return {
    start: start.value,
    end: end?.value ?? null,
    ...(start.written && { startWritten: start.written }),
    ...(end?.written && { endWritten: end.written }),
  };
}

/** A span from start to end; a span of no length is a point. */
function normalized(start: WorldDate, end: WorldDate | null): Placement {
  if (end === null) return placementOf(start, null);
  if (end.value === start.value && end.written === start.written) {
    return placementOf(start, null);
  }
  // "1182 to Harvest 1182" starts and ends in one place, and is still a span.
  if (end.value === start.value && !(start.written && end.written)) {
    return placementOf(start, null);
  }
  return end.value < start.value
    ? placementOf(end, start)
    : placementOf(start, end);
}

/** Where a placement ends, to the last day its dates can mean. */
export function placementEnd(
  placement: Placement,
  calendar: ChartCalendar,
): number {
  const last = lastPosition(startDateOf(placement), calendar);
  const end = endDateOf(placement);
  return end ? Math.max(last, lastPosition(end, calendar)) : last;
}

/** How far each end of a placement is certain, for dates less exact than a day. */
export interface Fade {
  /** Where the last day that the start can mean ends. */
  startsBy: number;
  /** Where the first day that the end can mean starts. */
  endsFrom: number;
  /** Where the last day that the placement can reach ends. */
  end: number;
}

/** Null when every date of the placement is exact or a plain number. */
export function placementFade(
  placement: Placement,
  calendar: ChartCalendar,
): Fade | null {
  const start = startDateOf(placement);
  const end = endDateOf(placement);
  const inexact = (date: WorldDate | null) =>
    !!date && lastPosition(date, calendar) > date.value;
  if (!inexact(start) && !inexact(end)) return null;
  const day = unitWidth("day", calendar);
  const reach = (date: WorldDate) =>
    inexact(date) ? lastPosition(date, calendar) + day : date.value;
  return {
    startsBy: reach(start),
    endsFrom: end ? end.value : start.value,
    end: Math.max(reach(start), end ? reach(end) : -Infinity),
  };
}

/**
 * An event's position on the chart, or null when it has none in this
 * calendar (a standard-mode date that is not ISO, or a custom-mode event
 * without a value) or is past the chart's edge.
 */
export function eventPlacement(
  event: Pick<
    TimelineEvent,
    | "date"
    | "endDate"
    | "dateValue"
    | "endDateValue"
    | "dateWritten"
    | "endDateWritten"
  >,
  calendar: ChartCalendar,
): Placement | null {
  const at = (value: number | null, written?: string | null) =>
    value === null ? null : { value, written: written ?? null };
  const [start, end] =
    calendar.mode === "custom"
      ? [event.dateValue ?? null, event.endDateValue ?? null]
      : [
          parseIsoDate(event.date),
          event.endDate ? parseIsoDate(event.endDate) : null,
        ];
  if (start === null) return null;
  const isDrawn = (value: number) =>
    isOnChart(
      calendar.mode === "custom" ? value : new Date(value).getFullYear(),
      calendar.mode,
    );
  if (!isDrawn(start) || (end !== null && !isDrawn(end))) return null;
  return normalized(
    at(start, event.dateWritten)!,
    at(end, event.endDateWritten),
  );
}

/** A chart position as a date label: "Mar 5, 2040", or "19 BBY" in a custom calendar. */
export function formatPosition(value: number, calendar: ChartCalendar): string {
  return dateLabel({ value, written: null }, calendar);
}

export function formatPlacement(
  placement: Placement,
  calendar: ChartCalendar,
): string {
  const start = dateLabel(startDateOf(placement), calendar);
  const end = endDateOf(placement);
  return end ? `${start} to ${dateLabel(end, calendar)}` : start;
}

export type EventDatesPatch = Pick<TimelineEvent, "date" | "endDate"> &
  Partial<
    Pick<
      TimelineEvent,
      "dateValue" | "endDateValue" | "dateWritten" | "endDateWritten"
    >
  >;

/**
 * The API fields that store a placement. A point clears the end. Custom
 * calendars store values and write the date labels from them; standard
 * calendars store ISO dates and leave the values alone. What was written is
 * sent in worlds with months, and in standard ones when either date gives only
 * a month or a year. `before` is the placement that this one replaces.
 */
export function placementPatch(
  placement: Placement,
  calendar: ChartCalendar,
  before?: Placement | null,
): EventDatesPatch {
  const start = startDateOf(placement);
  const end = endDateOf(placement);
  if (calendar.mode === "custom") {
    return {
      date: dateLabel(start, calendar),
      dateValue: start.value,
      endDate: end && dateLabel(end, calendar),
      endDateValue: end?.value ?? null,
      ...(calendar.months && {
        dateWritten: start.written,
        endDateWritten: end?.written ?? null,
      }),
    };
  }
  return {
    date: formatIsoDate(start.value),
    endDate: end && formatIsoDate(end.value),
    ...((start.written || before?.startWritten) && {
      dateWritten: start.written,
    }),
    ...((end?.written || before?.endWritten) && {
      endDateWritten: end?.written ?? null,
    }),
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

/** Everything the chart can draw. */
export function chartEdges({ mode }: ChartCalendar): Range {
  const [start, end] = [-Infinity, Infinity].map((side) =>
    mode === "custom" ? cutToChart(side, mode) : eraYearToValue(side),
  ) as [number, number];
  return { start, end };
}

/** An era's bounds on the chart, cut off at its edges. */
export function eraRange(
  era: Pick<Era, "startDate" | "endDate">,
  calendar: ChartCalendar,
): Range {
  if (calendar.mode === "custom") {
    return {
      start: cutToChart(era.startDate, "custom"),
      end: cutToChart(era.endDate, "custom"),
    };
  }
  return {
    start: eraYearToValue(era.startDate),
    end: eraYearToValue(era.endDate),
  };
}

/**
 * An era's bounds grown to contain its events, as the API grows them when an
 * event is saved outside its era (era-calendar.ts, expandEraToContain): to
 * whole years for standard and written dates, and exactly for plain numbers.
 * The chart uses it to show the growth while an event is dragged.
 */
export function stretchedEraRange(
  era: Pick<Era, "startDate" | "endDate">,
  placements: Placement[],
  calendar: ChartCalendar,
): Range {
  let start = era.startDate;
  let end = era.endDate;
  for (const placement of placements) {
    const last = placementEnd(placement, calendar);
    if (calendar.mode === "custom") {
      if (placement.start < start) {
        start = placement.startWritten
          ? Math.floor(placement.start)
          : placement.start;
      }
      if (last > end) {
        const written = placement.endWritten ?? placement.startWritten;
        end = written ? Math.ceil(last) : last;
      }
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
 * How finely a drag moves a date. Plain numbers move by whole values, or
 * tenths for finer steps. Calendars with months move by whole calendar units,
 * so a date keeps its day of the month.
 */
export type SnapUnit = "whole" | "tenth" | DateUnit;

/** Whether a drag moves by years, months, and days. */
function hasUnits(calendar: ChartCalendar): boolean {
  return calendar.mode === "standard" || !!calendar.months;
}

/** The width of a unit on the chart, on average. */
function unitWidth(unit: DateUnit, calendar?: ChartCalendar): number {
  if (calendar?.mode === "custom" && calendar.months) {
    return 1 / unitsInYear(unit, calendar.months);
  }
  return unit === "year" ? YEAR_MS : unit === "month" ? MONTH_MS : DAY_MS;
}

const DAY_MS = 86_400_000;
const YEAR_MS = DAY_MS * 365.2425;
const MONTH_MS = YEAR_MS / 12;

/** The units a writer can choose for drags, from large to small. */
export function dragSteps(calendar: ChartCalendar): SnapUnit[] {
  return hasUnits(calendar) ? ["year", "month", "day"] : ["whole", "tenth"];
}

/**
 * The unit a drag snaps to: the one the writer chose, or one that follows the
 * zoom. Calendars with months then use years while the chart shows more than
 * three years, months down to three months, and days below that. `finer` (the
 * Alt key) takes the next smaller unit.
 */
export function snapUnit(
  calendar: ChartCalendar,
  visibleSpan: number,
  finer: boolean,
  chosen: SnapUnit | null = null,
): SnapUnit {
  const steps = dragSteps(calendar);
  // A choice made before the world got or lost its months no longer applies.
  const unit =
    chosen && steps.includes(chosen) ? chosen : zoomUnit(calendar, visibleSpan);
  return finer ? (steps[steps.indexOf(unit) + 1] ?? unit) : unit;
}

function zoomUnit(calendar: ChartCalendar, visibleSpan: number): SnapUnit {
  if (!hasUnits(calendar)) return "whole";
  if (visibleSpan > unitWidth("year", calendar) * 3) return "year";
  return visibleSpan > unitWidth("month", calendar) * 3 ? "month" : "day";
}

function roundTenths(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * A dragged distance (chart units) as an amount of snap units: whole years,
 * months, or days in a calendar with months, and whole values or tenths on a
 * plain number line. Never -0, so a drag back to its start reads as no move.
 * Without a calendar the units are the standard one's.
 */
export function snapAmount(
  distance: number,
  unit: SnapUnit,
  calendar?: ChartCalendar,
): number {
  const amount =
    unit === "whole"
      ? Math.round(distance)
      : unit === "tenth"
        ? roundTenths(distance)
        : Math.round(distance / unitWidth(unit, calendar));
  return amount || 0;
}

/**
 * Moves a date by a dragged distance, rounded to whole snap units, or to the
 * smallest unit the date names when that is larger, so a month stays a month.
 * 31 January moved by a month is the end of February.
 */
export function shiftDate(
  date: WorldDate,
  distance: number,
  unit: SnapUnit,
  calendar: ChartCalendar,
): WorldDate {
  if (unit === "tenth") {
    const amount = snapAmount(distance, unit);
    return { value: roundTenths(date.value + amount), written: null };
  }
  const own = unit === "whole" ? "year" : unitFor(date, unit, calendar);
  const amount =
    unit === "whole"
      ? snapAmount(distance, unit)
      : snapAmount(distance, own, calendar);
  return shiftedDate(date, amount, own, calendar) ?? date;
}

/**
 * The date a click at `value` stands for: the nearest whole value (or tenth)
 * on a plain number line, and the year, month, or day under the pointer in a
 * calendar with months. A standard calendar gives the first day of the unit.
 */
export function snapDate(
  value: number,
  unit: SnapUnit,
  calendar: ChartCalendar,
): WorldDate {
  switch (unit) {
    case "whole":
      return { value: Math.round(value), written: null };
    case "tenth":
      return { value: roundTenths(value), written: null };
    default: {
      const date = dateAt(value, unit, calendar);
      return calendar.mode === "standard" ? { ...date, written: null } : date;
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
  const start = startDateOf(placement);
  if (kind === "point") return placementOf(start, null);
  if (placement.end !== null) return placement;
  return placementOf(start, shiftedDate(start, 1, "year", calendar) ?? start);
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
 * to one decimal place. A world's own calendar uses days within a year when
 * both dates give the day, and months when both give the month.
 */
export function durationLabel(
  placement: Placement,
  calendar: ChartCalendar,
): string | null {
  const { start, end } = placement;
  if (end === null) return null;
  if (calendar.mode === "custom") {
    const short =
      Math.abs(end - start) < 1 && shortDuration(placement, calendar);
    return `Lasts ${short || plural(roundTenths(end - start), "year")}`;
  }
  const days = Math.round((end - start) / DAY_MS);
  const months = monthsBetween(start, end);
  if (months < 2) return `Lasts ${plural(days, "day")}`;
  if (months % 12 === 0) return `Lasts ${plural(months / 12, "year")}`;
  if (months < 24) return `Lasts ${plural(months, "month")}`;
  return `Lasts ${plural(roundTenths(months / 12), "year")}`;
}

/** A length under a year in days or months, as exactly as the dates give it. */
function shortDuration(
  placement: Placement,
  calendar: ChartCalendar,
): string | null {
  const { months } = calendar;
  const start = writtenDate(startDateOf(placement), calendar);
  const end = writtenDate(endDateOf(placement)!, calendar);
  if (!months || !start || !end) return null;
  if (start.precision === "day" && end.precision === "day") {
    return plural(
      daysBetween(placement.start, placement.end!, calendar)!,
      "day",
    );
  }
  if (!("partId" in start) || !("partId" in end)) return null;
  const place = (value: number) => {
    const day = dayAt(value, calendar)!;
    const own = months.parts.filter(({ kind }) => kind === "month");
    const index = own.findIndex(({ id }) => id === day.partId);
    return index === -1 ? null : day.year * own.length + index;
  };
  const [from, to] = [place(placement.start), place(placement.end!)];
  return from === null || to === null || from === to
    ? null
    : plural(to - from, "month");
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
