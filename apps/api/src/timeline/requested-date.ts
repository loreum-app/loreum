import { BadRequestException } from "@nestjs/common";
import {
  readIso,
  readTypedDate,
  STANDARD_CALENDAR,
  type WrittenDate,
} from "@loreum/references";
import {
  dateMoment,
  parseIsoDate,
  roundCustomValue,
  storedDateLabel,
  storedDateOf,
  type StatusCalendar,
  type StoredDate,
} from "./era-calendar";

/*
 * Dates as requests give them. The first of these that is sent decides:
 *
 * 1. `dateWritten`: a date as it is stored ("1182/m11/14", "2040-03") or as
 *    people type it ("14 Frostfall 1182", "March 2040");
 * 2. `dateValue`, in a custom calendar: a plain number. The number a date
 *    already has leaves what its author wrote, so a client that doesn't know
 *    written dates can send a record back without losing a month;
 * 3. `date`: an ISO date in a standard calendar, and text to read in a custom
 *    one with months. In a custom one without months it is only a label.
 */

/** The most characters of a date as it is written or typed. */
export const MAX_WRITTEN_DATE = 200;

export interface RequestedDate {
  date?: string | null;
  dateValue?: number | null;
  dateWritten?: string | null;
}

const NO_DATE: StoredDate = { date: null, dateValue: null, dateWritten: null };

/** The names of months listed in an error. */
const LISTED_MONTHS = 24;

function invalid(message: string): never {
  throw new BadRequestException(message);
}

/** Reads a date's text in the world's calendar, or null when it isn't one. */
export function readDate(
  text: string,
  { mode, months, labels }: StatusCalendar,
): WrittenDate | null {
  if (mode === "custom") {
    return months && readTypedDate(months, labels, text);
  }
  return (
    readIso(text.trim()) ??
    readTypedDate(STANDARD_CALENDAR, NO_YEAR_LABELS, text)
  );
}

const NO_YEAR_LABELS = {
  prefix: null,
  suffix: null,
  beforeZeroPrefix: null,
  beforeZeroSuffix: null,
  zeroSide: "after",
} as const;

/** The date a text stands for. `which` starts the sentence of a refusal. */
export function requiredDate(
  text: string,
  calendar: StatusCalendar,
  which: string,
): WrittenDate {
  const written = readDate(text, calendar);
  if (written) return written;
  if (calendar.mode === "standard") {
    invalid(
      `${which} can't be read as a date. Write a day, a month, or a year, such as 2040-03-05, 2040-03, or 2040.`,
    );
  }
  if (!calendar.months) {
    invalid(
      `${which} needs a dateValue, because this world has no months to write dates with.`,
    );
  }
  const names = calendar.months.parts.map(({ name }) => name);
  const more = names.length > LISTED_MONTHS ? ", and others" : "";
  invalid(
    `${which} can't be read as a date of this world. Write it as "14 ${names[0]} 1182", "${names[0]} 1182", or "1182". Its months are ${names.slice(0, LISTED_MONTHS).join(", ")}${more}.`,
  );
}

const sameDay = (a: string | null, b: string | null) => {
  const day = a === null ? null : parseIsoDate(a);
  return day !== null && b !== null && day === parseIsoDate(b);
};

/**
 * One end of a period from a request, or null when it gives no date. Nulls
 * count as not sent, because a bound is always sent whole.
 */
export function requestedBoundDate(
  sent: RequestedDate,
  stored: StoredDate | null,
  calendar: StatusCalendar,
  which: string,
): StoredDate | null {
  const text = (value: unknown) =>
    typeof value === "string" ? value.trim() || null : null;
  const written = text(sent.dateWritten);
  const date = text(sent.date);
  const dateValue = sent.dateValue ?? null;
  if (written !== null) {
    return storedDateOf(requiredDate(written, calendar, which), calendar);
  }
  if (date === null && dateValue === null) return null;

  if (calendar.mode === "standard") {
    if (date === null || parseIsoDate(date) === null) {
      invalid(
        `${which} needs an ISO date (YYYY-MM-DD), because this world uses the standard calendar.`,
      );
    }
    const kept = stored && sameDay(date, stored.date);
    return { ...NO_DATE, date, dateWritten: kept ? stored.dateWritten : null };
  }
  if (dateValue === null && calendar.months && date !== null) {
    return stored?.date === date && dateMoment(stored, calendar)
      ? stored
      : storedDateOf(requiredDate(date, calendar, which), calendar);
  }
  if (dateValue === null || !Number.isFinite(dateValue)) {
    invalid(
      `${which} needs a dateValue, because this world uses a custom calendar.`,
    );
  }
  const plain: StoredDate = {
    date,
    dateValue,
    dateWritten: stored?.dateValue === dateValue ? stored.dateWritten : null,
  };
  return { ...plain, date: date ?? storedDateLabel(plain, calendar) };
}

/**
 * An event's date after a request that may give only some of its fields, or
 * undefined when it gives none. An event can have no place on the timeline,
 * and its date is then only a text.
 */
export function requestedEventDate(
  sent: RequestedDate,
  stored: StoredDate | null,
  calendar: StatusCalendar,
  which: string,
): StoredDate | undefined {
  const { date, dateWritten } = sent;
  if (
    date === undefined &&
    sent.dateValue === undefined &&
    dateWritten === undefined
  ) {
    return undefined;
  }
  const before = stored ?? NO_DATE;
  if (typeof dateWritten === "string") {
    const read = storedDateOf(
      requiredDate(dateWritten, calendar, which),
      calendar,
    );
    return calendar.mode === "standard"
      ? { ...read, dateValue: before.dateValue }
      : read;
  }
  const dateValue =
    typeof sent.dateValue === "number"
      ? roundCustomValue(sent.dateValue)
      : sent.dateValue;
  const after: StoredDate = {
    date: date === undefined ? before.date : date,
    dateValue: dateValue === undefined ? before.dateValue : dateValue,
    dateWritten: dateWritten === undefined ? before.dateWritten : null,
  };

  if (calendar.mode === "standard") {
    return sameDay(after.date, before.date)
      ? after
      : { ...after, dateWritten: null };
  }
  const { months } = calendar;
  if (!months) {
    return after.dateValue === before.dateValue
      ? after
      : { ...after, dateWritten: null };
  }
  if (typeof dateValue === "number") {
    const isKept = dateValue === before.dateValue;
    const placed = { ...after, dateWritten: isKept ? after.dateWritten : null };
    return { ...placed, date: storedDateLabel(placed, calendar) };
  }
  if (dateValue === undefined && dateWritten === undefined) {
    if (date === null) return NO_DATE;
    return date === before.date
      ? before
      : storedDateOf(requiredDate(date!, calendar, which), calendar);
  }
  // What was written is cleared, which leaves a plain number, or a text
  // without a place on the timeline.
  const plain = { ...after, dateWritten: null };
  return date === undefined
    ? { ...plain, date: storedDateLabel(plain, calendar) }
    : plain;
}
