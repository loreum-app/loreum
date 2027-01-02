import { daysOf } from "@loreum/references";
import type { Era, TimelineEvent } from "@loreum/types";
import {
  eraYearToValue,
  formatIsoDate,
  isOnChart,
  parseIsoDate,
  roundCustomValue,
  shiftLocalDate,
} from "@/lib/timeline-dates";
import {
  dateLabel,
  dayAt,
  monthsOf,
  placedDate,
  shiftedDate,
  writtenDate,
  type DateUnit,
  type WorldDate,
} from "@/lib/world-dates";
import {
  snapAmount,
  valueToEraYear,
  type ChartCalendar,
  type SnapUnit,
} from "./calendar";

/**
 * Moving an era and its events together on the chart. The API's shift
 * operation (POST /timeline/eras/:slug/shift) saves the move; these functions
 * show the same result while the era is dragged, using the API's arithmetic
 * (era-calendar.ts): standard calendars move by whole years, months, or days,
 * with a day the target month lacks clamped to its last day, and so do custom
 * calendars with months. Other custom calendars add the amount to every value,
 * rounded as the API stores it.
 */

/** How far an era is moved: an amount of `unit`s, as `snapAmount` measures it. */
export interface EraShift {
  amount: number;
  unit: SnapUnit;
}

/** The body of the API's shift request. */
export interface EraShiftRequest {
  amount: number;
  unit: "year" | "month" | "day" | "value";
}

/** The shift a drag of `distance` chart units makes, snapped to whole `unit`s. */
export function eraShiftFor(
  distance: number,
  unit: SnapUnit,
  calendar?: ChartCalendar,
): EraShift {
  return { amount: snapAmount(distance, unit, calendar), unit };
}

/** The API request for a shift. Plain number lines move by values. */
export function eraShiftRequest(shift: EraShift): EraShiftRequest {
  return {
    amount: shift.amount,
    unit:
      shift.unit === "whole" || shift.unit === "tenth" ? "value" : shift.unit,
  };
}

export type EraBounds = Pick<
  Era,
  "startDate" | "endDate" | "startWritten" | "endWritten"
>;

/**
 * An era's bounds after the shift, as the API stores them. A bound that can't
 * move that far stays, and the API refuses the move.
 */
export function shiftedEraBounds(
  era: EraBounds,
  shift: EraShift,
  calendar: ChartCalendar,
): EraBounds {
  const start = { value: era.startDate, written: era.startWritten ?? null };
  const end = { value: era.endDate, written: era.endWritten ?? null };
  const [newStart, newEnd] = [start, end].map(
    (bound) => shiftedBound(bound, shift, calendar) ?? bound,
  ) as [WorldDate, WorldDate];
  return {
    startDate: newStart.value,
    endDate: newEnd.value,
    startWritten: newStart.written,
    endWritten: newEnd.written,
  };
}

/** A bound is one point, so an inexact one moves from its first day. */
function shiftedBound(
  bound: WorldDate,
  { amount, unit }: EraShift,
  calendar: ChartCalendar,
): WorldDate | null {
  // The chart draws such a bound at its edge, so months and days from there
  // would be wrong.
  if (calendar.mode === "standard" && !isOnChart(bound.value, "standard")) {
    return null;
  }
  if (unit === "whole" || unit === "tenth") {
    return { value: roundCustomValue(bound.value + amount), written: null };
  }
  if (calendar.mode === "standard" && !bound.written) {
    // A year is a whole era-year number, so 2040 moves to 2043.
    if (unit === "year") return { ...bound, value: bound.value + amount };
    const moved = shiftLocalDate(eraYearToValue(bound.value), amount, unit);
    return { value: valueToEraYear(moved), written: null };
  }
  const onChart =
    calendar.mode === "standard"
      ? { ...bound, value: eraYearToValue(bound.value) }
      : bound;
  const moved = shiftedDate(
    exactEnoughFor(unit, onChart, calendar),
    amount,
    unit,
    calendar,
  );
  return calendar.mode === "standard"
    ? moved && { ...moved, value: valueToEraYear(moved.value) }
    : moved;
}

/** A bound by its first month or first day, when it is too inexact for a unit. */
function exactEnoughFor(
  unit: DateUnit,
  bound: WorldDate,
  calendar: ChartCalendar,
): WorldDate {
  const months = monthsOf(calendar);
  if (unit === "year" || !months) return bound;
  const written =
    writtenDate(bound, calendar) ??
    (Number.isInteger(bound.value)
      ? ({ precision: "year", year: bound.value } as const)
      : null);
  // A plain number inside a year is a day, which moves by any unit. The API
  // stores where it moved to as a day.
  if (!written) {
    const day = dayAt(bound.value, calendar);
    return day ? placedDate({ precision: "day", ...day }, calendar) : bound;
  }
  if (written.precision === "day") return bound;
  const { first } = daysOf(months, written);
  return placedDate(
    unit === "day"
      ? { precision: "day", ...first }
      : { precision: "part", year: first.year, partId: first.partId },
    calendar,
  );
}

export type ShiftedEventDates = Pick<
  TimelineEvent,
  | "date"
  | "endDate"
  | "dateValue"
  | "endDateValue"
  | "dateWritten"
  | "endDateWritten"
>;

/** Moves an ISO date's day, keeping any time written after it. */
function shiftIsoText(
  text: string,
  amount: number,
  unit: "year" | "month" | "day",
): string | null {
  const trimmed = text.trim();
  const ms = parseIsoDate(trimmed);
  if (ms === null) return null;
  const rest = trimmed.replace(/^-?\d{4,6}-\d{2}-\d{2}/, "");
  return formatIsoDate(shiftLocalDate(ms, amount, unit)) + rest;
}

/**
 * An event's dates after its era moves, or null when the event keeps its
 * dates: it has no position on this calendar, or one of them isn't exact
 * enough for the unit, as a year isn't for months. Custom calendars rewrite the
 * date labels from the new values; an event without an end label keeps none.
 * Standard calendars keep an end date that is not an ISO date as it is.
 */
export function shiftedEventDates(
  event: ShiftedEventDates,
  shift: EraShift,
  calendar: ChartCalendar,
): ShiftedEventDates | null {
  const endDate = event.endDate ?? null;
  if (calendar.mode === "custom") {
    if (event.dateValue == null) return null;
    const move = (value: number, written?: string | null) =>
      shift.unit === "whole" || shift.unit === "tenth"
        ? { value: roundCustomValue(value + shift.amount), written: null }
        : shiftedDate(
            { value, written: written ?? null },
            shift.amount,
            shift.unit,
            calendar,
          );
    const start = move(event.dateValue, event.dateWritten);
    const end =
      event.endDateValue == null
        ? null
        : move(event.endDateValue, event.endDateWritten);
    if (!start || (event.endDateValue != null && !end)) return null;
    return {
      date: dateLabel(start, calendar),
      dateValue: start.value,
      dateWritten: start.written,
      endDate: endDate !== null && end ? dateLabel(end, calendar) : endDate,
      endDateValue: end?.value ?? null,
      endDateWritten: end?.written ?? null,
    };
  }
  if (shift.unit !== "year" && shift.unit !== "month" && shift.unit !== "day") {
    return null;
  }
  const { amount, unit } = shift;
  const move = (text: string, written?: string | null) => {
    const value = parseIsoDate(text);
    if (value === null) return null;
    if (!written) return { date: shiftIsoText(text, amount, unit)!, written };
    const moved = shiftedDate({ value, written }, amount, unit, calendar);
    return (
      moved && { date: formatIsoDate(moved.value), written: moved.written }
    );
  };
  const start = move(event.date, event.dateWritten);
  const end = endDate ? move(endDate, event.endDateWritten) : null;
  if (!start || (endDate && !end && parseIsoDate(endDate) !== null))
    return null;
  return {
    date: start.date,
    dateValue: event.dateValue ?? null,
    dateWritten: start.written ?? null,
    endDate: end?.date ?? endDate,
    endDateValue: event.endDateValue ?? null,
    endDateWritten: end
      ? (end.written ?? null)
      : (event.endDateWritten ?? null),
  };
}

/**
 * How far a shift moves, signed: "+2 years", "-1 month", "+0.5 years".
 * Custom calendars count their values as years, as event durations do.
 * "No change" for a shift of nothing.
 */
export function eraShiftLabel(shift: EraShift): string {
  if (shift.amount === 0) return "No change";
  const sign = shift.amount > 0 ? "+" : "-";
  const size = Math.abs(shift.amount);
  const unit =
    shift.unit === "whole" || shift.unit === "tenth" ? "year" : shift.unit;
  return `${sign}${size} ${unit}${size === 1 ? "" : "s"}`;
}
