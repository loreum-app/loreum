/** Dates as text: writing them for readers and reading what people type. */

import { referenceKey } from "../reference-key";
import type { WorldCalendar, WrittenDate, YearLabels } from "./types";
import { isCalendarYear, yearLayout } from "./days";
import { readWritten } from "./written";

function hasBeforeZeroLabels(labels: YearLabels): boolean {
  return labels.beforeZeroPrefix !== null || labels.beforeZeroSuffix !== null;
}

/**
 * The label of a number on a custom timeline, e.g. "Year 402 AR" or "19 BBY".
 * Whole numbers are written as they are, others to at most one decimal place.
 * With before-zero labels, a value below 0 takes them even when it rounds to
 * 0 ("0 BBY" for -0.01), a value above 0 takes the regular labels, and 0
 * itself is on the calendar's zero side.
 */
export function yearLabel(value: number, labels: YearLabels): string {
  const tenths = Math.round(value * 10) / 10;
  if (isBeforeZero(value, labels)) {
    return `${labels.beforeZeroPrefix ?? ""}${Math.abs(tenths)}${labels.beforeZeroSuffix ?? ""}`;
  }
  // Avoids "-0" for values that round to zero from below.
  const text = String(tenths === 0 ? 0 : tenths);
  return `${labels.prefix ?? ""}${text}${labels.suffix ?? ""}`;
}

function isBeforeZero(value: number, labels: YearLabels): boolean {
  return (
    hasBeforeZeroLabels(labels) &&
    (value < 0 || (value === 0 && labels.zeroSide === "before"))
  );
}

/**
 * A written date for readers, never more exact than it was written:
 * "14 Frostfall 1182 AR", "Frostfall 1182 AR", or, when the year has words
 * before it, "14 Frostfall, Year 1182".
 */
export function writtenLabel(
  calendar: WorldCalendar,
  date: WrittenDate,
  labels: YearLabels,
): string {
  const year = yearLabel(date.year, labels);
  if (date.precision === "year") return year;
  const prefix = isBeforeZero(date.year, labels)
    ? labels.beforeZeroPrefix
    : labels.prefix;
  const separator = prefix?.trim() ? ", " : " ";
  return `${nameOf(calendar, date)}${separator}${year}`;
}

function nameOf(
  calendar: WorldCalendar,
  date: Exclude<WrittenDate, { precision: "year" }>,
): string {
  if (date.precision === "season") {
    return calendar.seasons.find(({ id }) => id === date.seasonId)?.name ?? "";
  }
  const placed = yearLayout(calendar, date.year).parts.find(
    ({ part }) => part.id === date.partId,
  );
  const name = placed?.part.name ?? "";
  const onlyDay = placed?.part.kind === "outside" && placed.days === 1;
  return date.precision === "day" && !onlyDay ? `${date.day} ${name}` : name;
}

/** A month, a stretch of days outside months, or a season, by its name. */
interface NamedPart {
  id: string;
  key: string;
}

/** The fewest letters a shortened name can have, as in "Mar 1182". */
const SHORTEST_NAME = 3;

/**
 * Reads a date as people type it: "14 Frostfall 1182", "Frostfall 14, 1182",
 * "Frostfall 1182", "Winter 1182", or "1182", with or without the calendar's
 * year labels, or as it is stored ("1182/m11/14"). A name can be shortened to
 * its first letters while they fit one name only. Null when the text is not a
 * date of this calendar.
 */
export function readTypedDate(
  calendar: WorldCalendar,
  labels: YearLabels,
  text: string,
): WrittenDate | null {
  const typed = referenceKey(text);
  const stored = readWritten(calendar, typed);
  if (stored) return stored;

  const names = namesOf(calendar);
  const dayFirst = /^(\d{1,5})(?:st|nd|rd|th)?\s+(.+)$/.exec(typed);
  // Whole names first, so "3 Kings 1182" is the festival "3 Kings" and not
  // the third day of something that starts with "Kings".
  for (const match of [wholeName, shortenedName]) {
    const named = match(names, typed);
    if (named) {
      const date =
        readAfterName(calendar, labels, named.id, null, named.rest) ??
        readDayThenYear(calendar, labels, named.id, named.rest);
      if (date) return date;
    }
    const later = dayFirst && match(names, dayFirst[2]!);
    if (later) {
      const day = Number(dayFirst[1]);
      const date = readAfterName(calendar, labels, later.id, day, later.rest);
      if (date) return date;
    }
  }
  const year = readYear(labels, typed);
  return year === null ? null : { precision: "year", year };
}

function namesOf(calendar: WorldCalendar): NamedPart[] {
  return [...calendar.parts, ...calendar.seasons]
    .map(({ id, name }) => ({ id, key: referenceKey(name) }))
    .sort((a, b) => b.key.length - a.key.length);
}

/** The longest name the text starts with, and what follows it. */
function wholeName(
  names: readonly NamedPart[],
  text: string,
): { id: string; rest: string } | null {
  const named = names.find(
    ({ key }) => text.startsWith(key) && /^[\s,]/.test(text.slice(key.length)),
  );
  return named
    ? { id: named.id, rest: afterSeparator(text.slice(named.key.length)) }
    : null;
}

/** The one name whose start the text's first word is. */
function shortenedName(
  names: readonly NamedPart[],
  text: string,
): { id: string; rest: string } | null {
  const match = /^([^\s,.]+)\.?(?=[\s,])(.*)$/.exec(text);
  const word = match?.[1] ?? "";
  if (word.length < SHORTEST_NAME) return null;
  const fitting = names.filter(({ key }) => key.startsWith(word));
  return fitting.length === 1
    ? { id: fitting[0]!.id, rest: afterSeparator(match![2]!) }
    : null;
}

function afterSeparator(text: string): string {
  return text.replace(/^[\s,]+/, "");
}

/** "Frostfall 14, 1182": what follows the name is a day and then a year. */
function readDayThenYear(
  calendar: WorldCalendar,
  labels: YearLabels,
  id: string,
  rest: string,
): WrittenDate | null {
  const match = /^(\d{1,5})(?:st|nd|rd|th)?[\s,]+(.+)$/.exec(rest);
  return match
    ? readAfterName(calendar, labels, id, Number(match[1]), match[2]!)
    : null;
}

function readAfterName(
  calendar: WorldCalendar,
  labels: YearLabels,
  id: string,
  day: number | null,
  yearText: string,
): WrittenDate | null {
  const year = readYear(labels, yearText);
  if (year === null) return null;
  return readWritten(calendar, `${year}/${id}${day === null ? "" : `/${day}`}`);
}

/** A whole year with either side's labels, or a bare signed number. */
function readYear(labels: YearLabels, text: string): number | null {
  const regular = numberBetween(
    text,
    labels.prefix,
    labels.suffix,
    // Without labels of their own, years before zero are written "Year -19".
    !hasBeforeZeroLabels(labels),
  );
  if (regular !== null && !(regular === 0 && isBeforeZero(0, labels))) {
    return regular;
  }
  if (hasBeforeZeroLabels(labels)) {
    const before = numberBetween(
      text,
      labels.beforeZeroPrefix,
      labels.beforeZeroSuffix,
      false,
    );
    // Year 0 is on one side only.
    if (before !== null && (before > 0 || labels.zeroSide === "before")) {
      return before === 0 ? 0 : -before;
    }
  }
  if (!/^-?\d{1,8}$/.test(text)) return null;
  // Adding 0 turns -0 into 0.
  const year = Number(text) + 0;
  return isCalendarYear(year) ? year : null;
}

/** The whole number a text holds between two labels, at least one non-empty. */
function numberBetween(
  text: string,
  prefix: string | null,
  suffix: string | null,
  signed: boolean,
): number | null {
  const before = referenceKey(prefix ?? "");
  const after = referenceKey(suffix ?? "");
  if (!before && !after) return null;
  if (!text.startsWith(before) || !text.endsWith(after)) return null;
  const middle = text.slice(before.length, text.length - after.length).trim();
  if (!(signed ? /^-?\d{1,8}$/ : /^\d{1,8}$/).test(middle)) return null;
  // Adding 0 turns -0 into 0.
  const year = Number(middle) + 0;
  return isCalendarYear(year) ? year : null;
}
