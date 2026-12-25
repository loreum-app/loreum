/**
 * Dates as their authors wrote them, which can be a year, a season, a month,
 * or a day. They are stored as text that names the calendar's parts by id:
 *
 *   1182           the year
 *   1182/s4        a season of it
 *   1182/m11       a month, or a stretch of days outside months
 *   1182/m11/14    a day
 */

import type { CalendarDay, WorldCalendar, WrittenDate } from "./types";
import {
  dayAtIndex,
  dayFromNumber,
  dayNumber,
  dayOfYear,
  isCalendarYear,
  positionOfDay,
  yearLayout,
} from "./days";

const WRITTEN = /^(-?\d{1,8})(?:\/([msx]\d{1,9})(?:\/(\d{1,5}))?)?$/;

/**
 * The date a stored text stands for, or null when it isn't one or names a
 * part or a day its year doesn't have. A single day outside months reads as
 * that day whether or not the text gives its number.
 */
export function readWritten(
  calendar: WorldCalendar,
  text: string,
): WrittenDate | null {
  const match = WRITTEN.exec(text);
  if (!match) return null;
  // Adding 0 turns the -0 of "-0" into 0.
  const year = Number(match[1]) + 0;
  const id = match[2];
  if (!isCalendarYear(year)) return null;
  if (id === undefined) return { precision: "year", year };
  if (id.startsWith("s")) {
    const known = calendar.seasons.some((season) => season.id === id);
    // A season can end in the next year, which must have days too.
    return known && match[3] === undefined && isCalendarYear(year + 1)
      ? { precision: "season", year, seasonId: id }
      : null;
  }
  const placed = yearLayout(calendar, year).parts.find(
    ({ part }) => part.id === id,
  );
  if (!placed || placed.days === 0) return null;
  if (match[3] === undefined) {
    return placed.part.kind === "outside" && placed.days === 1
      ? { precision: "day", year, partId: id, day: 1 }
      : { precision: "part", year, partId: id };
  }
  const day = Number(match[3]);
  return dayOfYear(calendar, { year, partId: id, day }) === null
    ? null
    : { precision: "day", year, partId: id, day };
}

/** The text a date is stored as. */
export function writtenText(date: WrittenDate): string {
  switch (date.precision) {
    case "year":
      return String(date.year);
    case "season":
      return `${date.year}/${date.seasonId}`;
    case "part":
      return `${date.year}/${date.partId}`;
    case "day":
      return `${date.year}/${date.partId}/${date.day}`;
  }
}

function seasonStart(
  calendar: WorldCalendar,
  year: number,
  index: number,
): CalendarDay {
  return { year, ...calendar.seasons[index]!.start };
}

/** The day before the season after this one starts. */
function seasonEnd(
  calendar: WorldCalendar,
  year: number,
  seasonId: string,
): CalendarDay {
  const order = calendar.seasons
    .map((season, index) => ({
      id: season.id,
      index,
      at: dayOfYear(calendar, seasonStart(calendar, year, index))!,
    }))
    .sort((a, b) => a.at - b.at);
  const place = order.findIndex(({ id }) => id === seasonId);
  const next = order[place + 1];
  const nextStart = next
    ? seasonStart(calendar, year, next.index)
    : seasonStart(calendar, year + 1, order[0]!.index);
  return dayFromNumber(calendar, dayNumber(calendar, nextStart) - 1);
}

/** The first and the last day a date can mean. */
export function daysOf(
  calendar: WorldCalendar,
  date: WrittenDate,
): { first: CalendarDay; last: CalendarDay } {
  switch (date.precision) {
    case "year":
      return {
        first: dayAtIndex(calendar, date.year, 0),
        last: dayAtIndex(
          calendar,
          date.year,
          yearLayout(calendar, date.year).days - 1,
        ),
      };
    case "season": {
      const index = calendar.seasons.findIndex(
        ({ id }) => id === date.seasonId,
      );
      return {
        first: seasonStart(calendar, date.year, index),
        last: seasonEnd(calendar, date.year, date.seasonId),
      };
    }
    case "part": {
      const placed = yearLayout(calendar, date.year).parts.find(
        ({ part }) => part.id === date.partId,
      )!;
      const { year, partId } = date;
      return {
        first: { year, partId, day: 1 },
        last: { year, partId, day: placed.days },
      };
    }
    case "day": {
      const { year, partId, day } = date;
      return { first: { year, partId, day }, last: { year, partId, day } };
    }
  }
}

/** The positions of the first and the last day a date can mean. */
export function spanOf(
  calendar: WorldCalendar,
  date: WrittenDate,
): { first: number; last: number } {
  const { first, last } = daysOf(calendar, date);
  return {
    first: positionOfDay(calendar, first),
    last: positionOfDay(calendar, last),
  };
}

/** The position a date is stored with: its first day's. */
export function positionOfWritten(
  calendar: WorldCalendar,
  date: WrittenDate,
): number {
  return spanOf(calendar, date).first;
}
