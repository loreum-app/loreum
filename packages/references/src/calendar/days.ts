/**
 * Days, years, and positions. A day has two numbers:
 *
 * - its day number, a count of days in which the first day of year 0 is 0.
 *   Weekdays, moons, and lengths in days use it;
 * - its position on the timeline: the year plus the share of that year that
 *   has passed, so a whole number is the first day of a year. Everything that
 *   orders or compares dates uses it.
 */

import type {
  CalendarDay,
  CalendarPart,
  LeapRule,
  WorldCalendar,
} from "./types";
import { MAX_CALENDAR_YEAR } from "./types";

/** A part in one year, with that year's leap days. */
export interface YearPart {
  part: CalendarPart;
  index: number;
  /** Days before it in the year. */
  offset: number;
  days: number;
}

export interface YearLayout {
  parts: YearPart[];
  /** Days in the year. */
  days: number;
}

/** The remainder of a division rounded down, which is never negative. */
export function modulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

/** Rounds a position as positions are stored, to six decimals and never -0. */
export function roundPosition(value: number): number {
  const rounded = Number(value.toFixed(6));
  return rounded === 0 ? 0 : rounded;
}

export function isCalendarYear(year: number): boolean {
  return Number.isInteger(year) && Math.abs(year) <= MAX_CALENDAR_YEAR;
}

export function leapApplies(rule: LeapRule, year: number): boolean {
  const falls = (every: number | null) =>
    every !== null && modulo(year - rule.from, every) === 0;
  return falls(rule.every) && (!falls(rule.except) || falls(rule.unless));
}

/**
 * How many years from 0 up to `year`, not included, a rule applies in.
 * Before year 0 it is the count from `year` up to 0, negated.
 */
function leapYearsBefore(rule: LeapRule, year: number): number {
  const count = (every: number | null) =>
    every === null
      ? 0
      : Math.floor((year - 1 - rule.from) / every) -
        Math.floor((-1 - rule.from) / every);
  return count(rule.every) - count(rule.except) + count(rule.unless);
}

// Years with the same leap rules in force have the same layout. The cache is
// keyed by the calendar object, which callers never change in place.
const layouts = new WeakMap<WorldCalendar, Map<string, YearLayout>>();

/** The parts of a year in order, with their days and where each starts. */
export function yearLayout(calendar: WorldCalendar, year: number): YearLayout {
  let known = layouts.get(calendar);
  if (!known) layouts.set(calendar, (known = new Map()));
  const inForce = calendar.leap.filter((rule) => leapApplies(rule, year));
  const key = calendar.leap
    .map((rule) => (inForce.includes(rule) ? "1" : "0"))
    .join("");
  const cached = known.get(key);
  if (cached) return cached;

  let offset = 0;
  const parts = calendar.parts.map((part, index) => {
    const days = inForce
      .filter((rule) => rule.partId === part.id)
      .reduce((sum, rule) => sum + rule.days, part.days);
    const placed = { part, index, offset, days };
    offset += days;
    return placed;
  });
  const layout = { parts, days: offset };
  known.set(key, layout);
  return layout;
}

/** Days from the start of year 0 to the start of a year; negative before it. */
export function daysBeforeYear(
  calendar: WorldCalendar,
  year: number,
  counts: (part: CalendarPart) => boolean = () => true,
): number {
  let commonDays = 0;
  let leapDays = 0;
  const counted = new Set<string>();
  for (const part of calendar.parts) {
    if (!counts(part)) continue;
    counted.add(part.id);
    commonDays += part.days;
  }
  for (const rule of calendar.leap) {
    if (counted.has(rule.partId)) {
      leapDays += rule.days * leapYearsBefore(rule, year);
    }
  }
  // Adding 0 turns -0 into 0.
  return year * commonDays + leapDays + 0;
}

/** Where a day is in its year, from 0; null when that year has no such day. */
export function dayOfYear(
  calendar: WorldCalendar,
  { year, partId, day }: CalendarDay,
): number | null {
  if (!isCalendarYear(year) || !Number.isInteger(day)) return null;
  const placed = yearLayout(calendar, year).parts.find(
    ({ part }) => part.id === partId,
  );
  if (!placed || day < 1 || day > placed.days) return null;
  return placed.offset + day - 1;
}

/** The day at an index of a year, which must be inside it. */
export function dayAtIndex(
  calendar: WorldCalendar,
  year: number,
  index: number,
): CalendarDay {
  const placed = yearLayout(calendar, year).parts.find(
    ({ offset, days }) => index >= offset && index < offset + days,
  );
  if (!placed) throw new RangeError(`Year ${year} has no day ${index}`);
  return { year, partId: placed.part.id, day: index - placed.offset + 1 };
}

/** A day that is known to exist, as an index of its year. */
export function indexOfDay(calendar: WorldCalendar, day: CalendarDay): number {
  const index = dayOfYear(calendar, day);
  if (index === null) {
    throw new RangeError(
      `The calendar has no day ${day.year}/${day.partId}/${day.day}`,
    );
  }
  return index;
}

export function dayNumber(calendar: WorldCalendar, day: CalendarDay): number {
  return daysBeforeYear(calendar, day.year) + indexOfDay(calendar, day);
}

/** The day with a day number; the inverse of `dayNumber`. */
export function dayFromNumber(
  calendar: WorldCalendar,
  number: number,
): CalendarDay {
  const averageDays = calendar.leap.reduce(
    (sum, rule) =>
      sum +
      rule.days *
        (1 / rule.every -
          (rule.except === null ? 0 : 1 / rule.except) +
          (rule.unless === null ? 0 : 1 / rule.unless)),
    calendar.parts.reduce((sum, part) => sum + part.days, 0),
  );
  // Leap days are spread unevenly, so the estimate can be a few years off.
  let year = Math.floor(number / averageDays);
  while (daysBeforeYear(calendar, year) > number) year--;
  while (daysBeforeYear(calendar, year + 1) <= number) year++;
  return dayAtIndex(calendar, year, number - daysBeforeYear(calendar, year));
}

/** Where a day is on the timeline. */
export function positionOfDay(
  calendar: WorldCalendar,
  day: CalendarDay,
): number {
  return roundPosition(
    day.year + indexOfDay(calendar, day) / yearLayout(calendar, day.year).days,
  );
}

/**
 * The day nearest a position, in the position's year; the inverse of
 * `positionOfDay`. Null for a year too far away to have days.
 */
export function dayAtPosition(
  calendar: WorldCalendar,
  position: number,
): CalendarDay | null {
  const year = Math.floor(position);
  if (!isCalendarYear(year)) return null;
  const { days } = yearLayout(calendar, year);
  const index = Math.min(Math.round((position - year) * days), days - 1);
  return dayAtIndex(calendar, year, index);
}
