import type { Era, TimelineEvent } from "@loreum/types";
import {
  customDateLabel,
  eraYearToValue,
  formatIsoDate,
  parseIsoDate,
  roundCustomValue,
  shiftLocalDate,
} from "@/lib/timeline-dates";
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
 * with a day the target month lacks clamped to its last day, and custom
 * calendars add the amount to every value, rounded as the API stores it.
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
export function eraShiftFor(distance: number, unit: SnapUnit): EraShift {
  return { amount: snapAmount(distance, unit), unit };
}

/** The API request for a shift. Custom calendars move by plain values. */
export function eraShiftRequest(shift: EraShift): EraShiftRequest {
  return {
    amount: shift.amount,
    unit:
      shift.unit === "whole" || shift.unit === "tenth" ? "value" : shift.unit,
  };
}

/** An era's bounds after the shift, as the API stores them. */
export function shiftedEraBounds(
  era: Pick<Era, "startDate" | "endDate">,
  shift: EraShift,
): Pick<Era, "startDate" | "endDate"> {
  const move = (bound: number): number => {
    switch (shift.unit) {
      case "whole":
      case "tenth":
        return roundCustomValue(bound + shift.amount);
      case "year":
        // A year is a whole era-year number, so 2040 moves to 2043.
        return bound + shift.amount;
      case "month":
      case "day":
        return valueToEraYear(
          shiftLocalDate(eraYearToValue(bound), shift.amount, shift.unit),
        );
    }
  };
  return { startDate: move(era.startDate), endDate: move(era.endDate) };
}

export type ShiftedEventDates = Pick<
  TimelineEvent,
  "date" | "endDate" | "dateValue" | "endDateValue"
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
 * An event's dates after its era moves, or null when the event has no
 * position on this calendar and keeps its dates. Custom calendars rewrite the
 * date labels from the new values; an event without an end label keeps none.
 * Standard calendars keep an end date that is not an ISO date as it is.
 */
export function shiftedEventDates(
  event: Pick<TimelineEvent, "date" | "endDate" | "dateValue" | "endDateValue">,
  shift: EraShift,
  calendar: ChartCalendar,
): ShiftedEventDates | null {
  const endDate = event.endDate ?? null;
  if (calendar.mode === "custom") {
    if (event.dateValue == null) return null;
    const dateValue = roundCustomValue(event.dateValue + shift.amount);
    const endDateValue =
      event.endDateValue == null
        ? null
        : roundCustomValue(event.endDateValue + shift.amount);
    return {
      date: customDateLabel(dateValue, calendar.labels),
      dateValue,
      endDate:
        endDate !== null && endDateValue !== null
          ? customDateLabel(endDateValue, calendar.labels)
          : endDate,
      endDateValue,
    };
  }
  if (shift.unit !== "year" && shift.unit !== "month" && shift.unit !== "day") {
    return null;
  }
  const date = shiftIsoText(event.date, shift.amount, shift.unit);
  if (date === null) return null;
  return {
    date,
    dateValue: event.dateValue ?? null,
    endDate: endDate
      ? (shiftIsoText(endDate, shift.amount, shift.unit) ?? endDate)
      : endDate,
    endDateValue: event.endDateValue ?? null,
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
