import {
  readWritten,
  STANDARD_CALENDAR,
  writtenLabel,
  type WorldCalendar,
  type WrittenDate,
} from "@loreum/references";
import type { CalendarDateChange } from "@loreum/types";
import {
  customDateLabel,
  dateMoment,
  eraBoundMoment,
  eraBoundOf,
  storedDateOf,
  type EraBound,
  type StatusCalendar,
  type StoredDate,
} from "./era-calendar";

/*
 * What a change of a world's calendar does to a date: the date keeps what its
 * author wrote, and its position and label follow. Where the new calendar has
 * no such day, month, or season, the date keeps the part that is left.
 */

/** A change from one calendar to another, and where removed months' dates go. */
export interface CalendarChange {
  from: StatusCalendar;
  to: StatusCalendar;
  /** The id of the month that a removed month's dates move to, by its id. */
  moves: ReadonlyMap<string, string>;
}

/** A date after a change of the calendar. */
export interface ChangedDate<D> {
  stored: D;
  /** The date in words before and after, when it lost or changed a part. */
  rewritten: { before: string; after: string } | null;
}

/** Whether a calendar change places dates again: it adds, alters, or removes months. */
export function placesDatesAgain(
  from: StatusCalendar,
  to: StatusCalendar,
): boolean {
  return JSON.stringify(from.months) !== JSON.stringify(to.months);
}

export function calendarMoves(
  changes: readonly CalendarDateChange[],
): ReadonlyMap<string, string> {
  return new Map(
    changes.flatMap(({ from, to }) => (to === null ? [] : [[from, to]])),
  );
}

/** What is left of a written date in another calendar. */
export function fitWritten(
  written: WrittenDate,
  months: WorldCalendar,
  moves: ReadonlyMap<string, string>,
): WrittenDate {
  const { year } = written;
  const texts: string[] = [];
  if (written.precision === "season") {
    texts.push(`${year}/${written.seasonId}`);
  } else if (written.precision !== "year") {
    const isKept = months.parts.some(({ id }) => id === written.partId);
    const partId = isKept ? written.partId : moves.get(written.partId);
    if (partId !== undefined) {
      if (written.precision === "day") {
        texts.push(`${year}/${partId}/${written.day}`);
      }
      texts.push(`${year}/${partId}`);
    }
  }
  for (const text of texts) {
    const read = readWritten(months, text);
    if (read) return read;
  }
  return { precision: "year", year };
}

const EXACTNESS = { year: 0, season: 1, part: 2, day: 3 } as const;

const partOf = (date: WrittenDate) =>
  date.precision === "part" || date.precision === "day" ? date.partId : null;

function wasRewritten(before: WrittenDate, after: WrittenDate): boolean {
  return (
    EXACTNESS[after.precision] < EXACTNESS[before.precision] ||
    partOf(after) !== partOf(before)
  );
}

function label(written: WrittenDate, { months, labels, mode }: StatusCalendar) {
  return mode === "custom" && months
    ? writtenLabel(months, written, labels)
    : writtenLabel(STANDARD_CALENDAR, written, NO_LABELS);
}

const NO_LABELS = {
  prefix: null,
  suffix: null,
  beforeZeroPrefix: null,
  beforeZeroSuffix: null,
  zeroSide: "after",
} as const;

/**
 * The calendar that says what an author wrote before the change. Without
 * months, a text from an earlier calendar can count again in the new one.
 */
const readIn = ({ from, to }: CalendarChange) =>
  from.mode === "custom" && !from.months ? to : from;

function fitted(
  written: WrittenDate,
  change: CalendarChange,
): { now: WrittenDate; rewritten: ChangedDate<unknown>["rewritten"] } {
  const { to, moves } = change;
  const now = fitWritten(written, to.months ?? STANDARD_CALENDAR, moves);
  return {
    now,
    rewritten: wasRewritten(written, now)
      ? { before: label(written, change.from), after: label(now, to) }
      : null,
  };
}

/** Whether dates are plain numbers in this calendar. */
export const hasPlainNumbers = ({ mode, months }: StatusCalendar) =>
  mode === "custom" && months === null;

/**
 * A stored date after the change, or null when the change leaves it alone: a
 * plain number, or a text without a place on the timeline. Without months in
 * the new calendar, a date keeps its number and the text of its author, which
 * counts again once the months are back.
 */
export function changedDate(
  stored: StoredDate,
  change: CalendarChange,
): ChangedDate<StoredDate> | null {
  const written = dateMoment(stored, readIn(change))?.written;
  if (!written) return null;
  if (hasPlainNumbers(change.to)) {
    return {
      stored: {
        ...stored,
        date: customDateLabel(stored.dateValue!, change.to.labels),
      },
      rewritten: null,
    };
  }
  const { now, rewritten } = fitted(written, change);
  const placed = storedDateOf(now, change.to);
  // An event can have an end without a label on a custom timeline.
  const hasNoLabel = stored.date === null && change.to.mode === "custom";
  return {
    stored: hasNoLabel ? { ...placed, date: null } : placed,
    rewritten,
  };
}

/** A bound of an era after the change (see changedDate). */
export function changedBound(
  { position, written: text }: EraBound,
  change: CalendarChange,
): ChangedDate<EraBound> | null {
  const { written } = eraBoundMoment(position, text, readIn(change));
  if (!written || hasPlainNumbers(change.to)) return null;
  const { now, rewritten } = fitted(written, change);
  return { stored: eraBoundOf(now, change.to), rewritten };
}

/**
 * Whether changing the calendar back gives the stored date again. Where it
 * doesn't, an undo needs the date as it was. A label is written again anyway.
 */
export function comesBack(
  before: StoredDate,
  after: StoredDate,
  { from, to }: CalendarChange,
): boolean {
  const back = changedDate(after, { from: to, to: from, moves: new Map() });
  return (
    back !== null &&
    back.stored.dateWritten === before.dateWritten &&
    back.stored.dateValue === before.dateValue &&
    (from.mode === "custom" || back.stored.date === before.date)
  );
}
