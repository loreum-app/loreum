/**
 * Calendar arithmetic for eras and the events inside them.
 *
 * A project's timeline is either "standard" (real-world calendar) or "custom"
 * (a plain number line). Eras store numbers in both modes: calendar years in
 * standard mode, where a fractional part is a fraction of that year (2040.5 is
 * about 2 July 2040, and 2040 is the start of 1 January 2040), and positions on
 * the number line in custom mode. Events store ISO dates (`date`, `endDate`) in
 * standard mode and numbers (`dateValue`, `endDateValue`) in custom mode.
 *
 * All calendar arithmetic is in UTC so a result never depends on the server's
 * time zone.
 */

export type TimelineMode = "standard" | "custom";

/** A calendar unit an era can be moved by in standard mode. */
export type CalendarUnit = "year" | "month" | "day";

/** How far to move an era: calendar units in standard mode, plain values in custom mode. */
export type EraShiftUnit = CalendarUnit | "value";

export interface EraRange {
  startDate: number;
  endDate: number;
}

export interface EventDates {
  date: string;
  endDate: string | null;
  dateValue: number | null;
  endDateValue: number | null;
}

const ISO_DATE = /^(-?\d{4,6})-(\d{2})-(\d{2})/;

/**
 * Decimal places a custom-calendar value keeps when stored. Adding binary
 * floating-point numbers leaves noise far past this point (4.6 + 0.1 is
 * 4.699999999999999), and rounding the result removes it. Six places keeps
 * every value people write on a year-like scale (labels show one decimal
 * place and the chart moves by tenths) and stays clear of the noise for
 * values up to about a billion, where a sum's error (about 2e-7) is still
 * less than half of the last kept place.
 */
export const CUSTOM_VALUE_DECIMALS = 6;

/**
 * A custom-calendar value rounded to CUSTOM_VALUE_DECIMALS, so arithmetic on
 * it stores a clean decimal. The web app rounds the same way
 * (lib/timeline-dates.ts).
 */
export function roundCustomValue(value: number): number {
  // toFixed rounds in decimal and is exact up to 1e21, unlike scaling by 1e6.
  const rounded = Number(value.toFixed(CUSTOM_VALUE_DECIMALS));
  return rounded === 0 ? 0 : rounded;
}

/** Normalizes a stored mode string; anything other than "custom" is standard. */
export function timelineMode(stored: string): TimelineMode {
  return stored === "custom" ? "custom" : "standard";
}

/**
 * Parses the date part of an ISO date ("2071-03-05", optionally followed by a
 * time). Returns UTC midnight of that day, or null when the text is not an
 * ISO date or names a day that does not exist.
 */
export function parseIsoDate(text: string): number | null {
  const match = ISO_DATE.exec(text.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  date.setUTCHours(0, 0, 0, 0);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.getTime();
}

/** Formats a UTC instant as an ISO date, YYYY-MM-DD. */
export function formatIsoDate(ms: number): string {
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  const yearText =
    year < 0
      ? `-${String(-year).padStart(4, "0")}`
      : String(year).padStart(4, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${yearText}-${month}-${day}`;
}

function startOfYear(year: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, 0, 1);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

/** The instant an era year number stands for. */
export function eraYearToMs(year: number): number {
  const whole = Math.floor(year);
  const start = startOfYear(whole);
  return start + (year - whole) * (startOfYear(whole + 1) - start);
}

/** The era year number for an instant; the inverse of `eraYearToMs`. */
export function msToEraYear(ms: number): number {
  const whole = new Date(ms).getUTCFullYear();
  const start = startOfYear(whole);
  return whole + (ms - start) / (startOfYear(whole + 1) - start);
}

/**
 * Moves an instant by whole calendar units. A day of the month that the target
 * month lacks is clamped to its last day, so 31 January plus one month is 28
 * or 29 February, and 29 February plus one year is 28 February.
 */
export function shiftMs(
  ms: number,
  amount: number,
  unit: CalendarUnit,
): number {
  const date = new Date(ms);
  if (unit === "day") {
    date.setUTCDate(date.getUTCDate() + amount);
    return date.getTime();
  }
  const months = unit === "year" ? amount * 12 : amount;
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  // Day 0 of the next month is the last day of this one.
  const lastDay = new Date(date);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  date.setUTCDate(Math.min(day, lastDay.getUTCDate()));
  return date.getTime();
}

/**
 * Moves an ISO date by whole calendar units, keeping any time part after the
 * date. Returns null when the text is not an ISO date.
 */
export function shiftIsoDate(
  text: string,
  amount: number,
  unit: CalendarUnit,
): string | null {
  const trimmed = text.trim();
  const ms = parseIsoDate(trimmed);
  if (ms === null) return null;
  const rest = trimmed.slice(ISO_DATE.exec(trimmed)![0].length);
  return formatIsoDate(shiftMs(ms, amount, unit)) + rest;
}

/**
 * Moves an era year number by whole calendar units. Whole-year moves keep a
 * whole year whole, so an era from 2040 to 2071 moved by 3 years runs from
 * 2043 to 2074.
 */
export function shiftEraYear(
  year: number,
  amount: number,
  unit: CalendarUnit,
): number {
  if (unit === "year") return year + amount;
  return msToEraYear(shiftMs(eraYearToMs(year), amount, unit));
}

/**
 * Where an event sits on its era's scale: era years in standard mode, values
 * in custom mode. A single-point event starts and ends at the same place.
 * Returns null when the event has no position in that mode (a standard-mode
 * date that is not ISO, or a custom-mode event without a dateValue).
 */
export function eventExtent(
  event: EventDates,
  mode: TimelineMode,
): { start: number; end: number } | null {
  if (mode === "custom") {
    if (event.dateValue === null) return null;
    const end = event.endDateValue ?? event.dateValue;
    return {
      start: Math.min(event.dateValue, end),
      end: Math.max(event.dateValue, end),
    };
  }
  const start = parseIsoDate(event.date);
  if (start === null) return null;
  const end = event.endDate ? (parseIsoDate(event.endDate) ?? start) : start;
  return {
    start: msToEraYear(Math.min(start, end)),
    end: msToEraYear(Math.max(start, end)),
  };
}

/**
 * Sorts events into timeline order, the order the gantt chart and the list
 * view show: by where each starts (see eventExtent), then by sortOrder among
 * events that start at the same place. Events with no position in the mode
 * come last, by sortOrder. Events tied on both keep their input order. A
 * span starts at the earlier of its two ends. The web app's list view
 * (compareEventsChronologically in apps/web/lib/timeline-dates.ts) and gantt
 * (eventPlacement) use the same rule; the two apps keep separate copies
 * because they place dates differently (UTC era years here, local
 * milliseconds there).
 */
export function sortChronologically<
  E extends EventDates & { sortOrder: number },
>(events: E[], mode: TimelineMode): E[] {
  const keyed = events.map((event) => ({
    event,
    start: eventExtent(event, mode)?.start ?? null,
  }));
  keyed.sort((a, b) => {
    if (a.start !== null && b.start !== null && a.start !== b.start) {
      return a.start - b.start;
    }
    if (a.start === null && b.start !== null) return 1;
    if (a.start !== null && b.start === null) return -1;
    return a.event.sortOrder - b.event.sortOrder;
  });
  return keyed.map(({ event }) => event);
}

/**
 * The era range after expanding it to contain an event, or null when it
 * already does.
 *
 * In standard mode the era grows to whole years: an era from 2040 to 2071
 * that gains an event on 5 March 2071 ends at 2072 (the start of 2072), not at
 * a fraction of 2071. In custom mode it grows exactly to the event's values.
 */
export function expandEraToContain(
  era: EraRange,
  event: EventDates,
  mode: TimelineMode,
): EraRange | null {
  const extent = eventExtent(event, mode);
  if (!extent) return null;
  if (extent.start >= era.startDate && extent.end <= era.endDate) return null;

  const start = mode === "standard" ? Math.floor(extent.start) : extent.start;
  const end = mode === "standard" ? Math.ceil(extent.end) : extent.end;
  return {
    startDate: Math.min(era.startDate, start),
    endDate: Math.max(era.endDate, end),
  };
}

/**
 * An event's dates after moving it with its era, or null when the event has
 * no position to move (see `eventExtent`). In custom mode the date labels are
 * rewritten from the new values, as a drag on the gantt chart does; an event
 * without an end label keeps none. In standard mode an end date that is not
 * an ISO date is left as it is.
 */
export function shiftEventDates(
  event: EventDates,
  amount: number,
  unit: EraShiftUnit,
  labels: CalendarLabels,
): EventDates | null {
  if (unit === "value") {
    if (event.dateValue === null) return null;
    const dateValue = roundCustomValue(event.dateValue + amount);
    const endDateValue =
      event.endDateValue === null
        ? null
        : roundCustomValue(event.endDateValue + amount);
    return {
      date: customDateLabel(dateValue, labels),
      dateValue,
      endDate:
        event.endDate !== null && endDateValue !== null
          ? customDateLabel(endDateValue, labels)
          : event.endDate,
      endDateValue,
    };
  }
  const date = shiftIsoDate(event.date, amount, unit);
  if (date === null) return null;
  return {
    date,
    dateValue: event.dateValue,
    endDate: event.endDate
      ? (shiftIsoDate(event.endDate, amount, unit) ?? event.endDate)
      : event.endDate,
    endDateValue: event.endDateValue,
  };
}

/** Which side of zero a custom calendar labels the value 0 on. */
export type ZeroSide = "before" | "after";

export const ZERO_SIDES = [
  "before",
  "after",
] as const satisfies readonly ZeroSide[];

export function isZeroSide(value: unknown): value is ZeroSide {
  return value === "before" || value === "after";
}

/** The stored zero side as the type, with anything unknown read as "after". */
export function zeroSide(stored: string): ZeroSide {
  return stored === "before" ? "before" : "after";
}

/** The labels a custom calendar puts around its numbers. */
export interface CalendarLabels {
  prefix: string | null;
  suffix: string | null;
  /**
   * Used for values below zero when either is set; such a value is then
   * written as its absolute value ("19 BBY" for -19). When both are null,
   * negative values keep the minus sign and the regular labels.
   */
  beforeZeroPrefix: string | null;
  beforeZeroSuffix: string | null;
  /**
   * The side whose labels 0 takes when before-zero labels are set: "before"
   * writes "0 BBY", "after" writes "0 ABY". Without before-zero labels, 0
   * always takes the regular labels.
   */
  zeroSide: ZeroSide;
}

/**
 * How far from 0 a value sits to be in year 0 on the side of zero that the
 * calendar's zero side does not name, such as -0.01 for "0 BBY" in a world
 * whose zero is labeled "0 ABY". The web app uses the same offset
 * (lib/timeline-chart/calendar.ts).
 */
export const YEAR_ZERO_OFFSET = 0.01;

/**
 * The display label for a custom-calendar value, e.g. "Year 402 AR" or
 * "19 BBY". Whole numbers are written as they are, others to at most one
 * decimal place (the gantt chart moves events in tenths when asked). With
 * before-zero labels, a value below 0 takes them even when it rounds to 0
 * ("0 BBY" for -0.01), a value above 0 takes the regular labels, and 0 itself
 * is on the calendar's zero side. The web app writes the same labels
 * (lib/timeline-dates.ts).
 */
export function customDateLabel(value: number, labels: CalendarLabels): string {
  const tenths = Math.round(value * 10) / 10;
  const hasBeforeZeroLabels =
    labels.beforeZeroPrefix !== null || labels.beforeZeroSuffix !== null;
  const beforeZero =
    hasBeforeZeroLabels &&
    (value < 0 || (value === 0 && labels.zeroSide === "before"));
  if (beforeZero) {
    return `${labels.beforeZeroPrefix ?? ""}${Math.abs(tenths)}${labels.beforeZeroSuffix ?? ""}`;
  }
  // Avoids "-0" for values that round to zero from below.
  const text = String(tenths === 0 ? 0 : tenths);
  return `${labels.prefix ?? ""}${text}${labels.suffix ?? ""}`;
}

/** A project's calendar labels, from its stored columns. */
export function calendarLabels(project: {
  timelineLabelPrefix: string | null;
  timelineLabelSuffix: string | null;
  timelineBeforeZeroPrefix: string | null;
  timelineBeforeZeroSuffix: string | null;
  timelineZeroSide: string;
}): CalendarLabels {
  return {
    prefix: project.timelineLabelPrefix,
    suffix: project.timelineLabelSuffix,
    beforeZeroPrefix: project.timelineBeforeZeroPrefix,
    beforeZeroSuffix: project.timelineBeforeZeroSuffix,
    zeroSide: zeroSide(project.timelineZeroSide),
  };
}
