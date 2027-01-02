import {
  dayAtPosition,
  readIso,
  readWritten,
  STANDARD_CALENDAR,
  TIMELINE_LIMIT,
  writtenLabel,
  type WorldCalendar,
  type WrittenDate,
  type YearLabels,
} from "@loreum/references";
import type { Era, TimelineEvent } from "@loreum/types";

/**
 * Timeline positions in the app. A project's timeline is either "standard"
 * (the real-world calendar) or "custom" (a plain number line):
 *
 * - Standard: events store ISO dates (`date`, `endDate`); eras store calendar
 *   years, where 2040 is the start of 1 January 2040 and a fraction is part of
 *   that year. The gantt chart works in epoch milliseconds of local midnight,
 *   matching its calendar grid, so these helpers read and write dates in local
 *   time. Converting through UTC would put a date on the previous or next day
 *   for anyone not on UTC.
 * - Custom: events store numbers (`dateValue`, `endDateValue`) plus a display
 *   label; eras store numbers on the same line. One is a year. In a world
 *   with months of its own, a date is written as text (`dateWritten`) and the
 *   number is where the year, month, or day starts (see lib/world-dates).
 */

export type TimelineMode = "standard" | "custom";

/** Which side of zero a custom-calendar value is on, for its label. */
export type ZeroSide = "before" | "after";

export interface TimelineConfig {
  timelineMode: string;
  /**
   * The date up to which the public wiki shows the story: an ISO date in a
   * standard calendar, a value in a custom one (the API builds its label).
   * Both null or absent show everything.
   */
  publicUntilDate?: string | null;
  publicUntilValue?: number | null;
  publicUntilWritten?: string | null;
  /**
   * The range the relationship map's time slider opens at, in timeline
   * positions; both null or absent open it at the whole timeline.
   */
  mapRangeStart?: number | null;
  mapRangeEnd?: number | null;
  timelineStart: number | null;
  timelineEnd: number | null;
  timelineLabelPrefix: string | null;
  timelineLabelSuffix: string | null;
  /**
   * Custom calendars only. When either is set, values below zero are written
   * by their absolute value with these labels ("19 BBY" for -19).
   */
  timelineBeforeZeroPrefix: string | null;
  timelineBeforeZeroSuffix: string | null;
  /**
   * The side whose labels 0 takes when before-zero labels are set: "before"
   * writes "0 BBY", "after" writes "0 ABY".
   */
  timelineZeroSide: ZeroSide;
  /** The months, weeks, seasons, and moons of a custom calendar. */
  timelineCalendar?: WorldCalendar | null;
  /** Names that calendar; a request that replaces it sends it back. */
  calendarVersion?: string;
}

/**
 * A custom-calendar value rounded to six decimal places, as the API stores
 * it (era-calendar.ts, roundCustomValue), so a value moved by floating-point
 * arithmetic (4.6 + 0.1 is 4.699999999999999) shows as it will be saved.
 */
export function roundCustomValue(value: number): number {
  const rounded = Number(value.toFixed(6));
  return rounded === 0 ? 0 : rounded;
}

export function timelineMode(config: TimelineConfig): TimelineMode {
  return config.timelineMode === "custom" ? "custom" : "standard";
}

const ISO_DATE = /^(-?\d{4,6})-(\d{2})-(\d{2})/;

function localDate(year: number, monthIndex: number, day: number): Date {
  const date = new Date(0);
  // setFullYear, unlike the Date constructor, keeps years 0 to 99 as written.
  date.setFullYear(year, monthIndex, day);
  date.setHours(0, 0, 0, 0);
  return date;
}

/**
 * Reads the date part of an ISO date ("2071-03-05", optionally followed by a
 * time) as local midnight of that day. Returns null for text that is not an
 * ISO date or names a day that does not exist.
 */
export function parseIsoDate(text: string): number | null {
  const match = ISO_DATE.exec(text.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = localDate(year, month, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date.getTime();
}

/**
 * A stored date's text, no more exact than its author wrote it: "2040-03" for
 * a standard date that has the first of March as its day. The label of a
 * custom date is as exact already.
 */
export function exactDateText(date: string, written?: string | null): string {
  return written && parseIsoDate(date) !== null ? written : date;
}

/** The date of the event that a status or an end of a period names. */
export function eventDateText({
  eventDate,
  eventDateWritten,
}: {
  eventDate: string | null;
  eventDateWritten: string | null;
}): string | null {
  return eventDate && exactDateText(eventDate, eventDateWritten);
}

/** The local calendar day an instant falls on, as YYYY-MM-DD. */
export function formatIsoDate(ms: number): string {
  const date = new Date(ms);
  const year = date.getFullYear();
  const yearText =
    year < 0
      ? `-${String(-year).padStart(4, "0")}`
      : String(year).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${yearText}-${month}-${day}`;
}

/**
 * Moves a local date by whole calendar units. A day the target month lacks
 * is clamped to its last day, so 31 January plus one month is the end of
 * February. The API moves era dates the same way (era-calendar.ts).
 */
export function shiftLocalDate(
  ms: number,
  amount: number,
  unit: "year" | "month" | "day",
): number {
  const date = new Date(ms);
  if (unit === "day") {
    date.setDate(date.getDate() + amount);
    return date.getTime();
  }
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + (unit === "year" ? amount * 12 : amount));
  // Day 0 of the next month is the last day of this one.
  const lastDay = new Date(date);
  lastDay.setMonth(lastDay.getMonth() + 1, 0);
  date.setDate(Math.min(day, lastDay.getDate()));
  return date.getTime();
}

/** An ISO date as a Date for date pickers, or undefined when unreadable. */
export function isoDateToPickerValue(text: string): Date | undefined {
  const ms = parseIsoDate(text);
  return ms === null ? undefined : new Date(ms);
}

/**
 * How far from zero the charts draw. JavaScript dates end about 800 years past
 * the last of these years.
 */
const CHART_EDGE = {
  standard: 271_000,
  custom: TIMELINE_LIMIT.custom,
} as const;

/** Whether the charts can draw an era year or a custom value where it is. */
export function isOnChart(position: number, mode: TimelineMode): boolean {
  return Math.abs(position) <= CHART_EDGE[mode];
}

/** An era year or a custom value, or the edge of the chart when it is past it. */
export function cutToChart(position: number, mode: TimelineMode): number {
  const edge = CHART_EDGE[mode];
  return Math.min(Math.max(position, -edge), edge);
}

/**
 * The instant (local time) a standard-calendar era year stands for. A year
 * past the edge of the charts gives the edge.
 */
export function eraYearToValue(eraYear: number): number {
  const year = cutToChart(eraYear, "standard");
  const whole = Math.floor(year);
  const start = localDate(whole, 0, 1).getTime();
  const next = localDate(whole + 1, 0, 1).getTime();
  return start + (year - whole) * (next - start);
}

export type CalendarLabelConfig = Pick<
  TimelineConfig,
  | "timelineLabelPrefix"
  | "timelineLabelSuffix"
  | "timelineBeforeZeroPrefix"
  | "timelineBeforeZeroSuffix"
  | "timelineZeroSide"
>;

/** The labels of a world's years, as the calendar functions take them. */
export function yearLabels(labels: CalendarLabelConfig): YearLabels {
  return {
    prefix: labels.timelineLabelPrefix,
    suffix: labels.timelineLabelSuffix,
    beforeZeroPrefix: labels.timelineBeforeZeroPrefix,
    beforeZeroSuffix: labels.timelineBeforeZeroSuffix,
    zeroSide: labels.timelineZeroSide,
  };
}

/** The real-world calendar writes years without words around them. */
export const NO_YEAR_LABELS: YearLabels = {
  prefix: null,
  suffix: null,
  beforeZeroPrefix: null,
  beforeZeroSuffix: null,
  zeroSide: "after",
};

/**
 * A custom-calendar number as text: whole numbers as they are, others to at
 * most one decimal place, without a trailing zero.
 */
function formatCustomNumber(value: number): string {
  const tenths = Math.round(value * 10) / 10;
  // Avoids "-0" for values that round to zero from below.
  return String(tenths === 0 ? 0 : tenths);
}

/**
 * The display label for a custom-calendar value, e.g. "Year 402 AR". When a
 * before-zero label is set, a value below zero is written by its absolute
 * value with those labels instead, e.g. "19 BBY" for -19 and "0 BBY" for
 * -0.01. A value above zero takes the regular labels, and 0 itself takes the
 * labels of the calendar's zero side ("0 BBY" or "0 ABY"). The API writes the
 * same labels (era-calendar.ts).
 */
export function customDateLabel(
  value: number,
  config: CalendarLabelConfig,
): string {
  const text = formatCustomNumber(value);
  const hasBeforeZeroLabels =
    config.timelineBeforeZeroPrefix != null ||
    config.timelineBeforeZeroSuffix != null;
  const beforeZero =
    hasBeforeZeroLabels &&
    (value < 0 || (value === 0 && config.timelineZeroSide === "before"));
  if (beforeZero) {
    return `${config.timelineBeforeZeroPrefix ?? ""}${text.replace("-", "")}${
      config.timelineBeforeZeroSuffix ?? ""
    }`;
  }
  return `${config.timelineLabelPrefix ?? ""}${text}${
    config.timelineLabelSuffix ?? ""
  }`;
}

/**
 * Where an event starts on the timeline: local epoch milliseconds in standard
 * mode, its value in custom mode. A span starts at the earlier of its two
 * ends, whichever order they were entered in, as the gantt places it and the
 * API orders it (eventExtent in apps/api/src/timeline/era-calendar.ts). Null
 * when the event has no position in that mode.
 */
export function eventStart(
  event: Pick<TimelineEvent, "date" | "dateValue" | "endDate" | "endDateValue">,
  mode: TimelineMode,
): number | null {
  if (mode === "custom") {
    if (event.dateValue == null) return null;
    return Math.min(event.dateValue, event.endDateValue ?? event.dateValue);
  }
  const start = parseIsoDate(event.date);
  if (start === null) return null;
  const end = event.endDate ? (parseIsoDate(event.endDate) ?? start) : start;
  return Math.min(start, end);
}

/**
 * Orders events by where they start on the timeline. Events without a
 * position come last, in their stored order.
 */
export function compareEventsChronologically(mode: TimelineMode) {
  return (a: TimelineEvent, b: TimelineEvent): number => {
    const aStart = eventStart(a, mode);
    const bStart = eventStart(b, mode);
    if (aStart !== null && bStart !== null && aStart !== bStart) {
      return aStart - bStart;
    }
    if (aStart === null && bStart !== null) return 1;
    if (aStart !== null && bStart === null) return -1;
    return a.sortOrder - b.sortOrder;
  };
}

/**
 * A position in a custom calendar for display: its number, or the day it
 * falls on when it is inside a year of a calendar with months.
 */
export function customPositionLabel(
  value: number,
  config: CalendarLabelConfig & Pick<TimelineConfig, "timelineCalendar">,
): string {
  const months = config.timelineCalendar;
  const day =
    months && !Number.isInteger(value) ? dayAtPosition(months, value) : null;
  return months && day
    ? writtenLabel(months, { precision: "day", ...day }, yearLabels(config))
    : customDateLabel(value, config);
}

/**
 * An era bound for display: as its author wrote it when that is given, or else
 * a year ("2040"), or a date when the bound falls inside a year
 * ("Feb 1, 2040"). A custom calendar without months has only numbers.
 */
export function formatEraBound(
  value: number,
  config: TimelineConfig,
  written: string | null = null,
): string {
  if (timelineMode(config) === "custom") {
    const months = config.timelineCalendar;
    const date = months && written ? readWritten(months, written) : null;
    return months && date
      ? writtenLabel(months, date, yearLabels(config))
      : customPositionLabel(value, config);
  }
  const date: WrittenDate | null = written ? readIso(written) : null;
  if (date && date.precision !== "day") {
    return writtenLabel(STANDARD_CALENDAR, date, NO_YEAR_LABELS);
  }
  if (!isOnChart(value, "standard")) return String(Math.floor(value));
  if (Number.isInteger(value)) return String(value);
  return new Date(eraYearToValue(value)).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatEraRange(
  era: Pick<Era, "startDate" | "endDate" | "startWritten" | "endWritten">,
  config: TimelineConfig,
): string {
  return `${formatEraBound(era.startDate, config, era.startWritten)} to ${formatEraBound(
    era.endDate,
    config,
    era.endWritten,
  )}`;
}
