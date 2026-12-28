/** Weekdays and moons, which are computed from a day and never stored. */

import type { CalendarDay, CalendarMoon, WorldCalendar } from "./types";
import {
  dayNumber,
  daysBeforeYear,
  indexOfDay,
  modulo,
  yearLayout,
} from "./days";
import { readWritten } from "./written";

/** A calendar's anchor: a stored text that names one day. */
export function readDay(
  calendar: WorldCalendar,
  text: string,
): CalendarDay | null {
  const written = readWritten(calendar, text);
  if (written?.precision !== "day") return null;
  const { year, partId, day } = written;
  return { year, partId, day };
}

/** Days that have weekdays between the start of year 0 and a day. */
function weekDayNumber(calendar: WorldCalendar, day: CalendarDay): number {
  return (
    daysBeforeYear(calendar, day.year, (part) => part.inWeek) +
    weekDaysBefore(calendar, day)
  );
}

/** Days that have weekdays before a day in its own year. */
function weekDaysBefore(calendar: WorldCalendar, day: CalendarDay): number {
  let count = 0;
  for (const { part, days } of yearLayout(calendar, day.year).parts) {
    if (part.id === day.partId) return count + day.day - 1;
    if (part.inWeek) count += days;
  }
  return count;
}

/** The same, counted from the start of the latest month. */
function weekDaysIntoMonth(calendar: WorldCalendar, day: CalendarDay): number {
  let count = 0;
  for (const { part, days } of yearLayout(calendar, day.year).parts) {
    if (part.kind === "month" && days > 0) count = 0;
    if (part.id === day.partId) return count + day.day - 1;
    if (part.inWeek) count += days;
  }
  return count;
}

/**
 * The index of a day's weekday, or null when the calendar has no week or the
 * day is outside it. In a week that restarts with each month, days outside
 * months go on from the month before them, or start the week at the start of
 * the year.
 */
export function weekdayOf(
  calendar: WorldCalendar,
  day: CalendarDay,
): number | null {
  const { week } = calendar;
  if (!week) return null;
  const part = calendar.parts.find(({ id }) => id === day.partId);
  if (!part?.inWeek) return null;
  // Throws for a day that doesn't exist, which has no weekday to give.
  indexOfDay(calendar, day);
  switch (week.restarts) {
    case "month":
      return modulo(weekDaysIntoMonth(calendar, day), week.days.length);
    case "year":
      return modulo(weekDaysBefore(calendar, day), week.days.length);
    case "never": {
      const anchor = week.anchor && readDay(calendar, week.anchor.date);
      if (!week.anchor || !anchor) return null;
      return modulo(
        weekDayNumber(calendar, day) -
          weekDayNumber(calendar, anchor) +
          week.anchor.weekday,
        week.days.length,
      );
    }
  }
}

export const MOON_PHASES = [
  "new",
  "waxing crescent",
  "first quarter",
  "waxing gibbous",
  "full",
  "waning gibbous",
  "last quarter",
  "waning crescent",
] as const;

export type MoonPhase = (typeof MOON_PHASES)[number];

export interface MoonOnDay {
  phase: MoonPhase;
  /** How far the cycle is at the middle of the day: 0 is new, 0.5 is full. */
  cycle: number;
}

/**
 * A moon on a day. The day is new, first quarter, full, or last quarter when
 * that moment falls between its start and its end, so each happens on one day
 * of a cycle. Null when the calendar can't place the moon.
 */
export function moonOn(
  calendar: WorldCalendar,
  moon: CalendarMoon,
  day: CalendarDay,
): MoonOnDay | null {
  const full = readDay(calendar, moon.fullOn);
  if (!full) return null;
  const sinceFull = dayNumber(calendar, day) - dayNumber(calendar, full);
  // Cycles since the new moon before `fullOn`, at a moment of the day.
  const cyclesAt = (offset: number) =>
    0.5 + (sinceFull + offset) / moon.cycleDays;
  const middle = cyclesAt(0);
  const cycle = middle - Math.floor(middle);
  const quarter = Math.ceil(cyclesAt(-0.5) * 4);
  const phase =
    quarter < cyclesAt(0.5) * 4
      ? modulo(quarter, 4) * 2
      : Math.floor(cycle * 4) * 2 + 1;
  return { phase: MOON_PHASES[phase]!, cycle };
}
