/** Moving a date by whole years, months, or days. */

import type { CalendarDay, WorldCalendar, WrittenDate } from "./types";
import {
  dayFromNumber,
  dayNumber,
  isCalendarYear,
  modulo,
  yearLayout,
} from "./days";

export type ShiftUnit = "year" | "month" | "day";

/**
 * A date moved by whole units, as exact as it was. A day its new month lacks
 * becomes that month's last. Null when the date isn't exact enough to move by
 * the unit (a bare year can't move by a month) or would leave the years that
 * have days.
 */
export function shiftWritten(
  calendar: WorldCalendar,
  date: WrittenDate,
  amount: number,
  unit: ShiftUnit,
): WrittenDate | null {
  const moved = shifted(calendar, date, amount, unit);
  return moved && isCalendarYear(moved.year) ? moved : null;
}

function shifted(
  calendar: WorldCalendar,
  date: WrittenDate,
  amount: number,
  unit: ShiftUnit,
): WrittenDate | null {
  if (unit === "day") {
    if (date.precision !== "day") return null;
    const day = dayFromNumber(calendar, dayNumber(calendar, date) + amount);
    return { precision: "day", ...day };
  }
  if (date.precision === "year" || date.precision === "season") {
    return unit === "year" ? { ...date, year: date.year + amount } : null;
  }
  const target =
    unit === "year"
      ? { year: date.year + amount, partId: date.partId }
      : monthAway(calendar, date, amount);
  const wanted = date.precision === "day" ? date.day : 1;
  const day = existingDay(calendar, { ...target, day: wanted });
  return date.precision === "day"
    ? { precision: "day", ...day }
    : { precision: "part", year: day.year, partId: day.partId };
}

/**
 * The month some months away. Days outside months count from the month
 * before them when they move later, and from the one after when earlier.
 */
function monthAway(
  calendar: WorldCalendar,
  { year, partId }: { year: number; partId: string },
  amount: number,
): { year: number; partId: string } {
  if (amount === 0) return { year, partId };
  const months = calendar.parts.filter(({ kind }) => kind === "month");
  let index = months.findIndex(({ id }) => id === partId);
  if (index === -1) {
    const place = calendar.parts.findIndex(({ id }) => id === partId);
    const before = calendar.parts
      .slice(0, place)
      .filter(({ kind }) => kind === "month").length;
    index = amount > 0 ? before - 1 : before;
  }
  const total = index + amount;
  return {
    year: year + Math.floor(total / months.length),
    partId: months[modulo(total, months.length)]!.id,
  };
}

/** The day itself, or the nearest day before it that its year has. */
function existingDay(calendar: WorldCalendar, day: CalendarDay): CalendarDay {
  const { parts } = yearLayout(calendar, day.year);
  const place = parts.findIndex(({ part }) => part.id === day.partId);
  const own = parts[place]!;
  if (own.days > 0) return { ...day, day: Math.min(day.day, own.days) };
  const earlier = parts
    .slice(0, place)
    .reverse()
    .find(({ days }) => days > 0);
  if (earlier) {
    return { year: day.year, partId: earlier.part.id, day: earlier.days };
  }
  const later = parts.slice(place).find(({ days }) => days > 0)!;
  return { year: day.year, partId: later.part.id, day: 1 };
}
