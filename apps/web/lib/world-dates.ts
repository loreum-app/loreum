import {
  dayAtPosition,
  dayFromNumber,
  dayNumber,
  daysOf,
  isWithinTimeline,
  isoText,
  positionOfDay,
  moonOn,
  readIso,
  readTypedDate,
  readWritten,
  shiftWritten,
  STANDARD_CALENDAR,
  weekdayOf,
  writtenLabel,
  writtenText,
  type CalendarDay,
  type CalendarMoon,
  type MoonOnDay,
  type WorldCalendar,
  type WrittenDate,
} from "@loreum/references";
import {
  customDateLabel,
  NO_YEAR_LABELS,
  parseIsoDate,
  roundCustomValue,
  shiftLocalDate,
  yearLabels,
  type CalendarLabelConfig,
  type TimelineMode,
} from "@/lib/timeline-dates";

/*
 * Dates as their authors wrote them, on the number line that the app's date
 * fields and the timeline chart share (see lib/timeline-dates): local epoch
 * milliseconds in a standard calendar and years in a custom one. A date less
 * exact than a day is placed on its first day.
 */

/** What reading and writing a world's dates takes. */
export interface DateCalendar {
  mode: TimelineMode;
  labels: CalendarLabelConfig;
  /** The months of a custom calendar that has its own; null or absent for none. */
  months?: WorldCalendar | null;
}

export interface WorldDate {
  value: number;
  /**
   * The date as it is stored: "1182/m11/14", "1182/m11", or "2040-03". Null
   * for a plain number and for a standard calendar's full date.
   */
  written: string | null;
}

export type DateUnit = "year" | "month" | "day";

/** The months a world's dates have; null when it counts in plain numbers. */
export function monthsOf(calendar: DateCalendar): WorldCalendar | null {
  return calendar.mode === "standard"
    ? STANDARD_CALENDAR
    : (calendar.months ?? null);
}

function positionOf(day: CalendarDay, calendar: DateCalendar): number {
  return calendar.mode === "standard"
    ? parseIsoDate(isoText({ precision: "day", ...day }))!
    : positionOfDay(calendar.months!, day);
}

/** A written date where the calendar puts it. The calendar must have months. */
export function placedDate(
  written: WrittenDate,
  calendar: DateCalendar,
): WorldDate {
  const { first } = daysOf(monthsOf(calendar)!, written);
  return {
    value: positionOf(first, calendar),
    written:
      calendar.mode === "custom"
        ? writtenText(written)
        : written.precision === "day" || written.precision === "season"
          ? null
          : isoText(written),
  };
}

/**
 * What the author of a date wrote, or null for a plain number. A standard
 * calendar's full date is the day it falls on.
 */
export function writtenDate(
  { value, written }: WorldDate,
  calendar: DateCalendar,
): WrittenDate | null {
  if (calendar.mode === "standard") {
    if (written) return readIso(written);
    const date = new Date(value);
    return {
      precision: "day",
      year: date.getFullYear(),
      partId: `m${date.getMonth() + 1}`,
      day: date.getDate(),
    };
  }
  return calendar.months && written
    ? readWritten(calendar.months, written)
    : null;
}

/** The position of the last day a date can mean. */
export function lastPosition(date: WorldDate, calendar: DateCalendar): number {
  const written = writtenDate(date, calendar);
  return written
    ? positionOf(daysOf(monthsOf(calendar)!, written).last, calendar)
    : date.value;
}

/** The day a position falls on, in a calendar with months. */
export function dayAt(
  value: number,
  calendar: DateCalendar,
): CalendarDay | null {
  if (calendar.mode === "standard") {
    const day = writtenDate({ value, written: null }, calendar);
    return day?.precision === "day" ? day : null;
  }
  return calendar.months ? dayAtPosition(calendar.months, value) : null;
}

/** The unit a position falls in, such as its month, as a date. */
export function dateAt(
  value: number,
  unit: DateUnit,
  calendar: DateCalendar,
): WorldDate {
  const day = dayAt(value, calendar);
  if (!day) return { value: Math.floor(value), written: null };
  const { year, partId } = day;
  if (unit === "year") return placedDate({ precision: "year", year }, calendar);
  return placedDate(
    unit === "month"
      ? // Reads a single day outside the months as that day.
        readWritten(monthsOf(calendar)!, `${year}/${partId}`)!
      : { precision: "day", ...day },
    calendar,
  );
}

/** A date for readers, never more exact than it was written. */
export function dateLabel(date: WorldDate, calendar: DateCalendar): string {
  if (calendar.mode === "standard") {
    const written = date.written ? readIso(date.written) : null;
    if (written && written.precision !== "day") {
      return writtenLabel(STANDARD_CALENDAR, written, NO_YEAR_LABELS);
    }
    return new Date(date.value).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }
  const written = writtenDate(date, calendar);
  return written
    ? writtenLabel(calendar.months!, written, labelsOf(calendar))
    : customDateLabel(date.value, calendar.labels);
}

/** The stored form of a date in words; other text as it is. */
export function writtenWords(
  text: unknown,
  calendar: DateCalendar,
): string | undefined {
  if (typeof text !== "string" || !text) return undefined;
  const date = writtenDate({ value: 0, written: text }, calendar);
  return date ? dateLabel(placedDate(date, calendar), calendar) : text;
}

/** A date as its field shows it for typing, which `readDateText` reads back. */
export function dateText(date: WorldDate, calendar: DateCalendar): string {
  const months = monthsOf(calendar);
  const written = writtenDate(date, calendar);
  return months && written
    ? writtenLabel(months, written, labelsOf(calendar))
    : dateLabel(date, calendar);
}

function labelsOf(calendar: DateCalendar) {
  return calendar.mode === "standard"
    ? NO_YEAR_LABELS
    : yearLabels(calendar.labels);
}

/** 1492-3-2 as 1492-03-02, and years as ISO text writes them. */
function paddedIso(text: string): string {
  const match = /^(-?)(\d{1,6})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(text);
  if (!match) return text;
  const [, sign, year, month, day] = match;
  const parts = [
    `${sign}${year!.padStart(4, "0")}`,
    month!.padStart(2, "0"),
    ...(day ? [day.padStart(2, "0")] : []),
  ];
  return parts.join("-");
}

/**
 * The date typed text stands for in a calendar with months: a day, a month, a
 * season, or a year. Null when it isn't one.
 */
export function readDateText(
  text: string,
  calendar: DateCalendar,
): WorldDate | null {
  const months = monthsOf(calendar);
  if (!months) return null;
  const typed = text.trim();
  const written =
    (calendar.mode === "standard" ? readIso(paddedIso(typed)) : null) ??
    readTypedDate(months, labelsOf(calendar), typed);
  if (!written) return null;
  // The app's dates reach less far than the calendar: about 270,000 years.
  if (
    calendar.mode === "standard" &&
    !isWithinTimeline(written.year, "standard")
  ) {
    return null;
  }
  return placedDate(written, calendar);
}

/** What a date field suggests typing, such as "14 Frostfall 1182". */
export function dateExample(calendar: DateCalendar): string {
  if (calendar.mode === "standard") return "2 March 1492, March 1492, or 1492";
  const month = calendar.months?.parts.find(({ kind }) => kind === "month");
  if (!month) return "1182";
  return `2 ${month.name} 1182, ${month.name} 1182, or 1182`;
}

/** A day's weekday by name; null when it has none. */
export function weekdayName(
  day: CalendarDay,
  months: WorldCalendar,
): string | null {
  const index = weekdayOf(months, day);
  return index === null ? null : (months.week?.days[index] ?? null);
}

/** The world's moons on a day. */
export function moonsOn(
  day: CalendarDay,
  months: WorldCalendar,
): { moon: CalendarMoon; on: MoonOnDay }[] {
  return months.moons.flatMap((moon) => {
    const on = moonOn(months, moon, day);
    return on ? [{ moon, on }] : [];
  });
}

/** How the app read a date: "14 Frostfall 1182 AR · Marketday · Selda: full moon". */
export function dateReading(date: WorldDate, calendar: DateCalendar): string {
  const label = dateLabel(date, calendar);
  const months = monthsOf(calendar);
  const written = writtenDate(date, calendar);
  if (!months || written?.precision !== "day") return label;
  const moons = moonsOn(written, months).map(
    ({ moon, on }) => `${moon.name}: ${moonPhaseText(on.phase)}`,
  );
  return [label, weekdayName(written, months), ...moons]
    .filter(Boolean)
    .join(" · ");
}

/** "full moon" and "new moon"; the other phases are written as they are. */
export function moonPhaseText(phase: MoonOnDay["phase"]): string {
  return phase === "full" || phase === "new" ? `${phase} moon` : phase;
}

const EXACTNESS = { year: 0, season: 0, part: 1, day: 2 } as const;
const UNIT_EXACTNESS = { year: 0, month: 1, day: 2 } as const;

/** The unit itself, or the smallest one the date can move by when it is larger. */
export function unitFor(
  date: WorldDate,
  unit: DateUnit,
  calendar: DateCalendar,
): DateUnit {
  const written = writtenDate(date, calendar);
  // A plain number stays one, and counts years.
  const exactness = written ? EXACTNESS[written.precision] : 0;
  if (exactness >= UNIT_EXACTNESS[unit]) return unit;
  return exactness === 1 ? "month" : "year";
}

/**
 * A date moved by whole units, as exact as it was. Null when it isn't exact
 * enough to move by the unit, as the API decides it (shiftEventDates).
 */
export function shiftedDate(
  date: WorldDate,
  amount: number,
  unit: DateUnit,
  calendar: DateCalendar,
): WorldDate | null {
  if (calendar.mode === "standard" && !date.written) {
    return { value: shiftLocalDate(date.value, amount, unit), written: null };
  }
  const months = monthsOf(calendar);
  const written = writtenDate(date, calendar);
  if (months && written) {
    const moved = shiftWritten(months, written, amount, unit);
    return moved && placedDate(moved, calendar);
  }
  if (unit === "year") {
    return { value: roundCustomValue(date.value + amount), written: null };
  }
  // A whole number names a year, and any other a day.
  if (!months || Number.isInteger(date.value)) return null;
  const day = dayAt(date.value, calendar);
  const moved =
    day && shiftWritten(months, { precision: "day", ...day }, amount, unit);
  return moved && { ...placedDate(moved, calendar), written: null };
}

/** Days from one position to a later one, in a calendar with months. */
export function daysBetween(
  from: number,
  to: number,
  calendar: DateCalendar,
): number | null {
  const months = monthsOf(calendar);
  const [first, last] = [dayAt(from, calendar), dayAt(to, calendar)];
  return months && first && last
    ? dayNumber(months, last) - dayNumber(months, first)
    : null;
}

/** How many of a unit a common year has, for scales and steps. */
export function unitsInYear(unit: DateUnit, months: WorldCalendar): number {
  switch (unit) {
    case "year":
      return 1;
    case "month":
      return months.parts.filter(({ kind }) => kind === "month").length;
    case "day":
      return months.parts.reduce((sum, { days }) => sum + days, 0) || 1;
  }
}

/** The first day of a unit after or before a position. */
export function nextUnitStart(
  value: number,
  direction: 1 | -1,
  unit: DateUnit,
  calendar: DateCalendar,
): number {
  const start = dateAt(value, unit, calendar);
  if (direction === -1 && value > start.value) return start.value;
  const months = monthsOf(calendar);
  const edge = direction === 1 ? lastPosition(start, calendar) : start.value;
  const day = dayAt(edge, calendar);
  if (!months || !day) return start.value + direction;
  const beside = dayFromNumber(months, dayNumber(months, day) + direction);
  return dateAt(positionOf(beside, calendar), unit, calendar).value;
}
