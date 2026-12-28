import { formatEraBound, type TimelineConfig } from "@/lib/timeline-dates";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import {
  dateAt,
  dateLabel,
  lastPosition,
  nextUnitStart,
  unitsInYear,
  type DateUnit,
} from "@/lib/world-dates";

/*
 * How the time sliders of the maps move in a world with months of its own: by
 * days, months, or years, which have uneven lengths. Other worlds step by
 * numbers (see sliderSteps in lib/galaxy/time).
 */

/** A step inside a year; null when steps are numbers, as whole years are. */
export type StepUnit = Exclude<DateUnit, "year"> | null;

/** What a slider with small steps of this size stops on. */
export function unitOfStep(step: number, config: TimelineConfig): StepUnit {
  const months = chartCalendar(config).months;
  if (!months || step >= 1) return null;
  // The steps are 1/12 or 1/365 of a year, so half as much again tells them apart.
  return step > 1.5 / unitsInYear("day", months) ||
    unitsInYear("day", months) === unitsInYear("month", months)
    ? "month"
    : "day";
}

/** The time a slider reaches one step on, or null when its steps are numbers. */
export function steppedTime(
  at: number,
  direction: 1 | -1,
  { step, large }: { step: number; large: boolean },
  config: TimelineConfig,
): number | null {
  const unit = unitOfStep(step, config);
  if (!unit) return null;
  const by: DateUnit = !large ? unit : unit === "day" ? "month" : "year";
  return nextUnitStart(at, direction, by, chartCalendar(config));
}

/** The nearest stop to a time that was dragged to. */
export function nearestStop(
  at: number,
  step: number,
  config: TimelineConfig,
): number {
  const unit = unitOfStep(step, config);
  if (!unit) return at;
  const calendar = chartCalendar(config);
  const before = dateAt(at, unit, calendar).value;
  const after = nextUnitStart(at, 1, unit, calendar);
  return at - before <= after - at ? before : after;
}

/**
 * Where a slider goes when its control reports a new value. The arrow and page
 * keys report a number of steps, which becomes the next day, month, or year;
 * Home, End, and a drag go to the reported value's stop.
 */
export function movedTo(
  value: number,
  from: number,
  key: string | null,
  step: number,
  config: TimelineConfig,
): number {
  const byStep = key !== null && key !== "Home" && key !== "End";
  const direction = value < from ? -1 : 1;
  const large = Math.abs(value - from) > step * 1.5;
  return (
    (byStep ? steppedTime(from, direction, { step, large }, config) : null) ??
    nearestStop(value, step, config)
  );
}

/** The time on a slider by the unit it steps by: "Frostfall 1182 AR". */
export function sliderTime(
  at: number,
  step: number,
  config: TimelineConfig,
): string {
  const unit = unitOfStep(step, config);
  const calendar = chartCalendar(config);
  if (unit) return dateLabel(dateAt(at, unit, calendar), calendar);
  // While the slider plays it is between years, which are named whole.
  return formatEraBound(calendar.months ? Math.floor(at) : at, config);
}

/** The same as part of a sentence: "in Frostfall 1182 AR", "on 14 Frostfall 1182 AR". */
export function duringSliderTime(
  at: number,
  step: number,
  config: TimelineConfig,
): string {
  const word = unitOfStep(step, config) === "day" ? "on" : "in";
  return `${word} ${sliderTime(at, step, config)}`;
}

/**
 * The span of time that counts as now: the whole day or month a slider in a
 * world with months is at, and half a step on either side elsewhere.
 */
export function nowOnSlider(
  at: number,
  step: number,
  config: TimelineConfig,
): { from: number; to: number } {
  const calendar = chartCalendar(config);
  if (!calendar.months) return { from: at - step / 2, to: at + step / 2 };
  const unit = unitOfStep(step, config);
  if (!unit && step > 1) return { from: at - step / 2, to: at + step / 2 };
  const date = dateAt(at, unit ?? "year", calendar);
  return { from: date.value, to: lastPosition(date, calendar) };
}
