import type { GalaxyCalendar } from "@loreum/types";
import {
  customPositionLabel,
  formatEraBound,
  roundCustomValue,
  timelineMode,
  type TimelineConfig,
} from "@/lib/timeline-dates";

/*
 * Map positions are the timeline positions the API computes
 * (apps/api/src/timeline/era-calendar.ts): values in a custom calendar, and
 * in a standard one era years measured in UTC, so a day is the same position
 * in every time zone. Date fields and the timeline chart work in local days
 * (lib/timeline-dates). These functions convert between the two by calendar
 * day, so a date the author picks lands on the position the API gives an
 * event on that date. Converting through local time instead moves a day by
 * the change in UTC offset since 1 January, which in a daylight-saving zone
 * puts an arrival and a departure on the same day at different positions.
 */

type Mode = GalaxyCalendar["timelineMode"];

function utcStartOfYear(year: number): number {
  const date = new Date(0);
  // setUTCFullYear, unlike Date.UTC, keeps years 0 to 99 as written.
  date.setUTCFullYear(year, 0, 1);
  return date.getTime();
}

/** The UTC instant an era year stands for; the API's eraYearToMs. */
function eraYearToUtc(year: number): number {
  const whole = Math.floor(year);
  const start = utcStartOfYear(whole);
  return start + (year - whole) * (utcStartOfYear(whole + 1) - start);
}

/** The era year of a UTC instant; the API's msToEraYear. */
function utcToEraYear(ms: number): number {
  const whole = new Date(ms).getUTCFullYear();
  const start = utcStartOfYear(whole);
  return whole + (ms - start) / (utcStartOfYear(whole + 1) - start);
}

/**
 * The chart value of the day a map position falls on: local midnight of
 * that day in a standard calendar, and the value rounded as stored in a
 * custom one.
 */
export function chartValueAt(position: number, mode: Mode): number {
  if (mode === "custom") return roundCustomValue(position);
  const day = new Date(eraYearToUtc(position));
  const local = new Date(0);
  local.setFullYear(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  local.setHours(0, 0, 0, 0);
  return local.getTime();
}

/** The map position of a chart value's day, as the API places an event on it. */
export function positionOf(value: number, mode: Mode): number {
  if (mode === "custom") return value;
  const local = new Date(value);
  const day = new Date(0);
  day.setUTCFullYear(local.getFullYear(), local.getMonth(), local.getDate());
  return utcToEraYear(day.getTime());
}

/**
 * A map position as text: as its author wrote it when that is given, or else
 * a year ("2040"), or the date its day starts on
 * ("Jun 10, 2024"), in a standard calendar, and a label in a custom one.
 */
export function formatMapTime(
  position: number,
  calendar: TimelineConfig,
  written: string | null = null,
): string {
  if (written) return formatEraBound(position, calendar, written);
  if (timelineMode(calendar) === "custom") {
    return customPositionLabel(position, calendar);
  }
  if (Number.isInteger(position)) return String(position);
  return new Date(eraYearToUtc(position)).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}
