import {
  checkCalendar,
  daysOf,
  dayAtPosition,
  pointAt,
  positionOfWritten,
  readIso,
  isoText,
  readWritten,
  shiftWritten,
  STANDARD_CALENDAR,
  storedMoment,
  writtenLabel,
  writtenText,
  yearLabel,
  type Moment,
  type WorldCalendar,
  type WrittenDate,
  type YearLabels,
} from "@loreum/references";

/**
 * Calendar arithmetic for eras and the events inside them.
 *
 * A project's timeline is either "standard" (real-world calendar) or "custom"
 * (a number line on which one is a year). A custom timeline can have months of
 * its own (Project.timelineCalendar). A date is then stored as its author
 * wrote it, for example "1182/m11", together with the position of its first
 * day; see docs/superpowers/specs/2026-12-24-invented-calendars.md. Eras store numbers in both modes: calendar years in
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

/** A date as it is stored. */
export interface StoredDate {
  date: string | null;
  dateValue: number | null;
  /** What its author wrote, when that isn't a plain number or an ISO date. */
  dateWritten: string | null;
}

export interface EventDates {
  date: string;
  endDate: string | null;
  dateValue: number | null;
  endDateValue: number | null;
  dateWritten: string | null;
  endDateWritten: string | null;
}

/** The columns every read of an event's dates needs. */
export const eventDatesSelect = {
  date: true,
  dateValue: true,
  dateWritten: true,
  endDate: true,
  endDateValue: true,
  endDateWritten: true,
} as const;

/** How a world places and writes dates. */
export interface StatusCalendar {
  mode: TimelineMode;
  labels: CalendarLabels;
  /**
   * The months of a custom timeline that has them; null for one that counts in
   * plain numbers, and for the standard calendar.
   */
  months: WorldCalendar | null;
}

/** The project columns that say how a world places and writes dates. */
export const calendarSelect = {
  timelineMode: true,
  timelineLabelPrefix: true,
  timelineLabelSuffix: true,
  timelineBeforeZeroPrefix: true,
  timelineBeforeZeroSuffix: true,
  timelineZeroSide: true,
  timelineCalendar: true,
} as const;

/** A world's calendar from its project row. */
export function statusCalendarOf(project: {
  timelineMode: string;
  timelineLabelPrefix: string | null;
  timelineLabelSuffix: string | null;
  timelineBeforeZeroPrefix: string | null;
  timelineBeforeZeroSuffix: string | null;
  timelineZeroSide: string;
  timelineCalendar: unknown;
}): StatusCalendar {
  const mode = timelineMode(project.timelineMode);
  return {
    mode,
    labels: calendarLabels(project),
    months: mode === "custom" ? storedCalendar(project.timelineCalendar) : null,
  };
}

/**
 * A stored calendar, or null for none. One that this release can't read
 * counts as none, and the world's dates as plain numbers.
 */
export function storedCalendar(stored: unknown): WorldCalendar | null {
  return stored == null ? null : checkCalendar(stored).calendar;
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

/** A real-world day as an instant, at UTC midnight. */
function isoMs({
  year,
  partId,
  day,
}: {
  year: number;
  partId: string;
  day: number;
}) {
  const date = new Date(0);
  date.setUTCFullYear(year, Number(partId.slice(1)) - 1, day);
  return date.getTime();
}

/** The positions of the first and last day of a real-world date. */
export function standardSpan(written: WrittenDate): {
  first: number;
  last: number;
} {
  const { first, last } = daysOf(STANDARD_CALENDAR, written);
  return { first: msToEraYear(isoMs(first)), last: msToEraYear(isoMs(last)) };
}

/** An instant's day in the standard calendar, as an author would write it. */
function writtenDayOf(ms: number): WrittenDate {
  const date = new Date(ms);
  return {
    precision: "day",
    year: date.getUTCFullYear(),
    partId: `m${date.getUTCMonth() + 1}`,
    day: date.getUTCDate(),
  };
}

/**
 * When a stored date is, or null when it has no position: a standard date
 * that is not ISO, or a custom one without a number. What the author wrote
 * counts only while its first day is where the date says, because a release
 * that doesn't know the text can move the date alone.
 */
export function dateMoment(
  { date, dateValue, dateWritten }: StoredDate,
  calendar: Pick<StatusCalendar, "mode" | "months">,
): Moment | null {
  if (calendar.mode === "custom") {
    return storedMoment(calendar.months, dateValue, dateWritten);
  }
  const ms = date === null ? null : parseIsoDate(date);
  if (ms === null) return null;
  const written = dateWritten === null ? null : readIso(dateWritten);
  const at = msToEraYear(ms);
  if (written) {
    const span = standardSpan(written);
    if (span.first === at) return { ...span, written };
  }
  return { first: at, last: at, written: writtenDayOf(ms) };
}

/**
 * What the author of a stored date wrote, or null when it is a plain number,
 * a full ISO date, or a text that no longer counts (see dateMoment).
 */
export function shownWritten(
  stored: StoredDate,
  calendar: Pick<StatusCalendar, "mode" | "months">,
): string | null {
  if (stored.dateWritten === null) return null;
  const written = dateMoment(stored, calendar)?.written;
  if (!written) return null;
  if (calendar.mode === "custom") return writtenText(written);
  return written.precision === "day" ? null : stored.dateWritten;
}

/** A date with only the written text that counts (see shownWritten). */
export function withShownDate<D extends StoredDate>(
  stored: D,
  calendar: Pick<StatusCalendar, "mode" | "months">,
): D {
  return { ...stored, dateWritten: shownWritten(stored, calendar) };
}

/**
 * An event as another record names it, with one text for its date: as exact as
 * its author wrote it, so a standard date known to the month is "2040-03" and
 * not the first of March. A custom date's label is as exact already.
 */
export function eventReference<
  E extends { date: string; dateWritten: string | null },
>({ dateWritten, ...event }: E): Omit<E, "dateWritten"> {
  return { ...event, date: exactDateText(event.date, dateWritten) };
}

/** A stored date's text, no more exact than what its author wrote. */
export function exactDateText(
  date: string,
  dateWritten: string | null,
): string {
  const written = dateWritten === null ? null : readIso(dateWritten);
  const ms = parseIsoDate(date);
  return written &&
    ms !== null &&
    standardSpan(written).first === msToEraYear(ms)
    ? dateWritten!
    : date;
}

/** An event with only the written dates that count (see shownWritten). */
export function withShownDates<E extends EventDates>(
  event: E,
  calendar: Pick<StatusCalendar, "mode" | "months">,
): E {
  return {
    ...event,
    dateWritten: shownWritten(startOf(event), calendar),
    endDateWritten: shownWritten(endOf(event), calendar),
  };
}

/**
 * A date as the world writes it: custom-calendar dates are labelled with the
 * world's current months and labels, so a changed calendar shows the new
 * ones; standard-calendar dates show as stored.
 */
export function storedDateLabel(
  stored: StoredDate,
  calendar: StatusCalendar,
): string | null {
  if (calendar.mode !== "custom" || stored.dateValue === null) {
    return stored.date;
  }
  const written = dateMoment(stored, calendar)?.written;
  return written && calendar.months
    ? writtenLabel(calendar.months, written, calendar.labels)
    : customDateLabel(stored.dateValue, calendar.labels);
}

/** A date for a text, as exact as its author wrote it. */
export function dateText(
  stored: StoredDate,
  calendar: StatusCalendar,
): string | null {
  return calendar.mode === "standard"
    ? (shownWritten(stored, calendar) ?? stored.date)
    : storedDateLabel(stored, calendar);
}

/** A bound of an era for a text; in a standard calendar, its year alone. */
export function eraBoundText(
  position: number,
  written: string | null,
  calendar: StatusCalendar,
): string {
  if (calendar.mode === "standard") return String(Math.floor(position));
  const read =
    eraBoundMoment(position, written, calendar).written ??
    (calendar.months && writtenOfPlain(position, calendar.months));
  return read && calendar.months
    ? writtenLabel(calendar.months, read, calendar.labels)
    : customDateLabel(position, calendar.labels);
}

/** The date an event starts at. */
export function startOf(event: EventDates): StoredDate {
  const { date, dateValue, dateWritten } = event;
  return { date, dateValue, dateWritten };
}

/** The date an event ends at, with nulls when it has no end of its own. */
export function endOf(event: EventDates): StoredDate {
  return {
    date: event.endDate,
    dateValue: event.endDateValue,
    dateWritten: event.endDateWritten,
  };
}

/** The date an event is over: its end, or its start when it has none. */
export function lastDateOf(event: EventDates): StoredDate {
  const isPoint =
    event.endDateValue === null &&
    (event.dateValue !== null || event.endDate === null);
  return {
    date: event.endDate ?? event.date,
    dateValue: event.endDateValue ?? event.dateValue,
    dateWritten: isPoint ? event.dateWritten : event.endDateWritten,
  };
}

/** The earlier and the later end of an event, or null when it has no position. */
export function eventMoments(
  event: EventDates,
  calendar: Pick<StatusCalendar, "mode" | "months">,
): { start: Moment; end: Moment } | null {
  const start = dateMoment(startOf(event), calendar);
  if (!start) return null;
  const end = dateMoment(endOf(event), calendar) ?? start;
  return end.first < start.first ? { start: end, end: start } : { start, end };
}

/**
 * Where an event sits on its era's scale: era years in standard mode, values
 * in custom mode. A date less exact than a day reaches to its last day, and
 * another single-point event starts and ends at the same place. Null when the
 * event has no position (see dateMoment).
 */
export function eventExtent(
  event: EventDates,
  calendar: Pick<StatusCalendar, "mode" | "months">,
): { start: number; end: number } | null {
  const moments = eventMoments(event, calendar);
  return (
    moments && {
      start: moments.start.first,
      end: Math.max(moments.start.last, moments.end.last),
    }
  );
}

/** What the author wrote as an event's first and last date, where it counts. */
export function extentWritten(
  event: EventDates,
  calendar: Pick<StatusCalendar, "mode" | "months">,
): { startWritten?: string; endWritten?: string } {
  const moments = eventMoments(event, calendar);
  if (!moments) return {};
  const swapped =
    dateMoment(startOf(event), calendar)!.first !== moments.start.first;
  const first = shownWritten(startOf(event), calendar);
  const end = endOf(event);
  // An event without an end of its own ends as it starts.
  const last = dateMoment(end, calendar) ? shownWritten(end, calendar) : first;
  const [start, stop] = swapped ? [last, first] : [first, last];
  return {
    ...(start !== null && { startWritten: start }),
    ...(stop !== null && { endWritten: stop }),
  };
}

/** One bound of an era, which is the first day of what its author wrote. */
export function eraBoundMoment(
  position: number,
  written: string | null,
  calendar: Pick<StatusCalendar, "mode" | "months">,
): Moment {
  const read =
    written === null
      ? null
      : calendar.months
        ? readWritten(calendar.months, written)
        : calendar.mode === "standard"
          ? readIso(written)
          : null;
  const first =
    read &&
    (calendar.months
      ? positionOfWritten(calendar.months, read)
      : standardSpan(read).first);
  return { ...pointAt(position), written: first === position ? read : null };
}

/** An era with only the written bounds that count (see eraBoundMoment). */
export function withShownBounds<
  E extends EraRange & {
    startWritten: string | null;
    endWritten: string | null;
  },
>(era: E, calendar: Pick<StatusCalendar, "mode" | "months">): E {
  const shown = (position: number, written: string | null) =>
    eraBoundMoment(position, written, calendar).written ? written : null;
  return {
    ...era,
    startWritten: shown(era.startDate, era.startWritten),
    endWritten: shown(era.endDate, era.endWritten),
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
>(events: E[], calendar: Pick<StatusCalendar, "mode" | "months">): E[] {
  const keyed = events.map((event) => ({
    event,
    start: eventExtent(event, calendar)?.start ?? null,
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
 * a fraction of 2071. In custom mode it grows to whole years for a date
 * written with the world's months, and else exactly to the event's values.
 */
export function expandEraToContain(
  era: EraRange,
  event: EventDates,
  calendar: Pick<StatusCalendar, "mode" | "months">,
): EraRange | null {
  const extent = eventExtent(event, calendar);
  const moments = eventMoments(event, calendar);
  if (!extent || !moments) return null;
  if (extent.start >= era.startDate && extent.end <= era.endDate) return null;

  const start = moments.start.written ? Math.floor(extent.start) : extent.start;
  const end = moments.end.written ? Math.ceil(extent.end) : extent.end;
  return {
    startDate: Math.min(era.startDate, start),
    endDate: Math.max(era.endDate, end),
  };
}

/** The columns that store what an author wrote. */
export function storedDateOf(
  written: WrittenDate,
  calendar: StatusCalendar,
): StoredDate {
  if (calendar.months) {
    return {
      date: writtenLabel(calendar.months, written, calendar.labels),
      dateValue: positionOfWritten(calendar.months, written),
      dateWritten: writtenText(written),
    };
  }
  const { first } = daysOf(STANDARD_CALENDAR, written);
  return {
    date: isoText({ precision: "day", ...first }),
    dateValue: null,
    dateWritten:
      written.precision === "day" || written.precision === "season"
        ? null
        : isoText(written),
  };
}

/** "value" is years on a custom timeline, where one is a year. */
const calendarUnit = (unit: EraShiftUnit): CalendarUnit =>
  unit === "value" ? "year" : unit;

/** A plain number that is a whole one names a year, and any other a day. */
function writtenOfPlain(
  position: number,
  months: WorldCalendar,
): WrittenDate | null {
  if (Number.isInteger(position)) return { precision: "year", year: position };
  const day = dayAtPosition(months, position);
  return day && { precision: "day", ...day };
}

/**
 * A stored date moved by whole units, as exact as it was, or null when it has
 * no position or isn't exact enough to move by the unit: a year can't move by
 * a month.
 */
function shiftStoredDate(
  stored: StoredDate,
  amount: number,
  unit: EraShiftUnit,
  calendar: StatusCalendar,
): StoredDate | null {
  const moment = dateMoment(stored, calendar);
  if (!moment) return null;
  if (calendar.mode === "standard") {
    if (shownWritten(stored, calendar) === null) {
      const date = shiftIsoDate(stored.date!, amount, calendarUnit(unit));
      return date === null ? null : { ...stored, date, dateWritten: null };
    }
    const moved = shiftWritten(
      STANDARD_CALENDAR,
      moment.written!,
      amount,
      calendarUnit(unit),
    );
    return (
      moved && {
        ...storedDateOf(moved, calendar),
        dateValue: stored.dateValue,
      }
    );
  }
  const { months } = calendar;
  if (months && moment.written) {
    const moved = shiftWritten(
      months,
      moment.written,
      amount,
      calendarUnit(unit),
    );
    return moved && storedDateOf(moved, calendar);
  }
  let position = moment.first + amount;
  if (calendarUnit(unit) !== "year") {
    const plain = months && writtenOfPlain(moment.first, months);
    const moved =
      plain && shiftWritten(months, plain, amount, calendarUnit(unit));
    if (!moved) return null;
    position = positionOfWritten(months, moved);
  }
  const dateValue = roundCustomValue(position);
  return {
    date: customDateLabel(dateValue, calendar.labels),
    dateValue,
    dateWritten: null,
  };
}

/**
 * An event's dates after moving it with its era, or null when it can't move:
 * it has no position (see `dateMoment`), or one of its dates isn't exact
 * enough for the unit. In custom mode the date labels are rewritten from the
 * new values, as a drag on the gantt chart does; an event without an end
 * label keeps none. An end that has no position is left as it is.
 */
export function shiftEventDates(
  event: EventDates,
  amount: number,
  unit: EraShiftUnit,
  calendar: StatusCalendar,
): EventDates | null {
  const start = shiftStoredDate(startOf(event), amount, unit, calendar);
  if (!start) return null;
  const dates = { ...start, date: start.date ?? event.date };
  const end = endOf(event);
  if (!dateMoment(end, calendar)) {
    return {
      ...dates,
      endDate: event.endDate,
      endDateValue: event.endDateValue,
      endDateWritten: event.endDateWritten,
    };
  }
  const moved = shiftStoredDate(end, amount, unit, calendar);
  return (
    moved && {
      ...dates,
      endDate: event.endDate === null ? null : moved.date,
      endDateValue: moved.dateValue,
      endDateWritten: moved.dateWritten,
    }
  );
}

/** A bound of an era: its position, and what its author wrote. */
export interface EraBound {
  position: number;
  written: string | null;
}

/**
 * A bound of an era after moving it. A bound is one point, so one that names
 * only a year moves by months or days from the first of that year. Null when
 * it would leave the years that have days.
 */
export function shiftEraBound(
  { position, written }: EraBound,
  amount: number,
  unit: EraShiftUnit,
  calendar: StatusCalendar,
): EraBound | null {
  const own = eraBoundMoment(position, written, calendar).written;
  const months = calendar.months ?? STANDARD_CALENDAR;
  const byYear = calendarUnit(unit) === "year";
  if (!own && (calendar.mode === "standard" || byYear)) {
    return {
      position:
        calendar.mode === "standard"
          ? shiftEraYear(position, amount, calendarUnit(unit))
          : roundCustomValue(position + amount),
      written: null,
    };
  }
  const start = own ?? writtenOfPlain(position, months);
  if (!start) return null;
  const moved = shiftWritten(
    months,
    exactEnoughFor(calendarUnit(unit), start, months),
    amount,
    calendarUnit(unit),
  );
  return moved && eraBoundOf(moved, calendar);
}

/** A date by its first month or first day, when it is too inexact for a unit. */
function exactEnoughFor(
  unit: CalendarUnit,
  date: WrittenDate,
  months: WorldCalendar,
): WrittenDate {
  if (unit === "year" || date.precision === "day") return date;
  const { first } = daysOf(months, date);
  if (unit === "day") return { precision: "day", ...first };
  return { precision: "part", year: first.year, partId: first.partId };
}

/** The bound that a written date stands for: its first day. */
export function eraBoundOf(
  written: WrittenDate,
  calendar: StatusCalendar,
): EraBound {
  return calendar.months
    ? {
        position: positionOfWritten(calendar.months, written),
        written: writtenText(written),
      }
    : {
        position: standardSpan(written).first,
        written: written.precision === "season" ? null : isoText(written),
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
export type CalendarLabels = YearLabels;

/**
 * How far from 0 a value sits to be in year 0 on the side of zero that the
 * calendar's zero side does not name, such as -0.01 for "0 BBY" in a world
 * whose zero is labeled "0 ABY". The web app uses the same offset
 * (lib/timeline-chart/calendar.ts).
 */
export const YEAR_ZERO_OFFSET = 0.01;

/**
 * The display label for a custom-calendar value, e.g. "Year 402 AR" or
 * "19 BBY" (see yearLabel). The web app writes the same labels
 * (lib/timeline-dates.ts).
 */
export const customDateLabel = yearLabel;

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
