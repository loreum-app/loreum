/** Comparing dates that can be less exact than a day. */

import type { CalendarDay, WorldCalendar, WrittenDate } from "./types";
import { dayAtPosition, roundPosition } from "./days";
import { positionOfWritten, readWritten, spanOf } from "./written";

/**
 * When something is, in positions. A written date reaches from the first to
 * the last day it can mean. A plain number is one point: worlds without
 * months have only those, and one keeps its meaning when its world gets
 * months.
 */
export interface Moment {
  first: number;
  last: number;
  /** The date as written; null for a plain number. */
  written: WrittenDate | null;
}

/** A plain number as a moment. */
export function pointAt(position: number): Moment {
  return { first: position, last: position, written: null };
}

/**
 * The moment a stored date stands for, or null when it has no position. The
 * written text counts only while it agrees with the number: a release that
 * doesn't know the text can change the number alone, and the date is then
 * that number.
 */
export function storedMoment(
  calendar: WorldCalendar | null,
  value: number | null,
  text: string | null,
): Moment | null {
  if (value === null) return null;
  const written = calendar && text ? readWritten(calendar, text) : null;
  if (!calendar || !written || positionOfWritten(calendar, written) !== value) {
    return pointAt(value);
  }
  return { ...spanOf(calendar, written), written };
}

/**
 * Whether something may be later than a limit, such as the story cutoff or
 * the players' present. Between two written dates, one that could be later
 * counts as later, so an inexact date gives nothing away. A plain number on
 * either side is compared by position alone.
 */
export function mayBeAfter(moment: Moment, limit: Moment): boolean {
  return moment.written && limit.written
    ? moment.last > limit.last
    : moment.first > limit.first;
}

/** Whether a period certainly ends before it starts. */
export function endsBeforeStart(start: Moment, end: Moment): boolean {
  return end.last < start.first;
}

/**
 * Whether two periods certainly overlap. A null end is open. Periods that
 * only touch, or whose inexact ends may only touch, don't.
 */
export function certainlyOverlap(
  a: { start: Moment | null; end: Moment | null },
  b: { start: Moment | null; end: Moment | null },
): boolean {
  const startsBefore = (start: Moment | null, end: Moment | null) =>
    start === null || end === null || start.last < end.first;
  return startsBefore(a.start, b.end) && startsBefore(b.start, a.end);
}

/** A number of years, and whether it is the closest that can be told. */
export interface YearCount {
  years: number;
  approximate: boolean;
}

/**
 * Whole years from one moment to a later one, counted by anniversaries. When
 * the dates don't tell whether the last anniversary has passed, the count
 * includes it and is approximate, except between two bare years, where it is
 * their difference. Next to a written date a whole plain number counts as its
 * year. Two plain numbers are only subtracted, so what a world shows of them
 * stays the same when it gets months.
 */
export function yearsBetween(
  calendar: WorldCalendar,
  from: Moment,
  to: Moment,
): YearCount {
  const start = daysIn(calendar, from);
  const end = daysIn(calendar, to);
  // Null for years too far away to have days.
  if ((!from.written && !to.written) || !start || !end) {
    return { years: plainYears(from.first, to.first), approximate: false };
  }
  const most = anniversaries(calendar, start.first, end.last);
  if (start.wholeYear && end.wholeYear) {
    return { years: most, approximate: false };
  }
  return {
    years: most,
    approximate: anniversaries(calendar, start.last, end.first) !== most,
  };
}

/** Whole years between two plain numbers, without floating-point noise. */
export function plainYears(from: number, to: number): number {
  return Math.floor(roundPosition(to - from));
}

function daysIn(
  calendar: WorldCalendar,
  moment: Moment,
): { first: CalendarDay; last: CalendarDay; wholeYear: boolean } | null {
  const wholeYear =
    moment.written === null
      ? Number.isInteger(moment.first)
      : moment.written.precision === "year";
  const span = wholeYear
    ? { first: moment.first, last: moment.first + 1 - 1e-6 }
    : moment;
  const first = dayAtPosition(calendar, span.first);
  const last = dayAtPosition(calendar, span.last);
  return first && last ? { first, last, wholeYear } : null;
}

function anniversaries(
  calendar: WorldCalendar,
  from: CalendarDay,
  to: CalendarDay,
): number {
  const index = (day: CalendarDay) =>
    calendar.parts.findIndex((part) => part.id === day.partId);
  const parts = index(to) - index(from);
  const reached = parts > 0 || (parts === 0 && to.day >= from.day);
  return to.year - from.year - (reached ? 0 : 1);
}
