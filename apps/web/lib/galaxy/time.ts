import {
  ageAtPosition,
  ageEndText,
  ageKind,
  ageText,
  lifeLabelKind,
  type WorldCalendar,
} from "@loreum/references";
import type { GalaxyEntity, GalaxyEra, GalaxyEvent } from "@loreum/types";
import { duringSliderTime, nowOnSlider, sliderTime } from "@/lib/story-steps";
import { timelineMode, type TimelineConfig } from "@/lib/timeline-dates";
import { unitsInYear } from "@/lib/world-dates";

const NOT_YET = {
  CHARACTER: "Not yet born",
  ORGANIZATION: "Not yet founded",
  ITEM: "Not yet built",
  LOCATION: "Not yet known",
} as const;

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * An entity's age at the slider year, such as "Age 41 in 0 BBY". Null for
 * kinds without an age and for years before the entity's start.
 */
export function lifeLine(
  entity: GalaxyEntity,
  at: number,
  calendar: TimelineConfig,
  step = 1,
): string | null {
  const age = ageAtPosition(
    entity.life,
    ageKind(entity.type),
    at,
    timelineMode(calendar),
  );
  if (age === null) return null;
  const text = capitalized(ageText(age));
  const now = duringSliderTime(at, step, calendar);
  if (age.kind === "character") {
    return age.ended ? text : `${text} ${now}`;
  }
  if (!age.ended) return `${text}, ${now}`;
  return age.endDate ? `${text}, ${ageEndText(age)}` : text;
}

/**
 * The latest status change at the slider year, such as "Deceased by 10 ABY".
 * The status that started the entity's existence isn't repeated; before that
 * start the line says the entity doesn't exist yet.
 */
export function statusLine(
  entity: GalaxyEntity,
  at: number,
  calendar: TimelineConfig,
  step = 1,
): string | null {
  if (entity.life.start !== null && entity.life.start > at) {
    return `${NOT_YET[entity.type]} ${duringSliderTime(at, step, calendar)}`;
  }
  const reached = entity.statuses.filter(
    (s) =>
      s.position <= at &&
      !(
        s.position === entity.life.start && lifeLabelKind(s.status) === "start"
      ),
  );
  const latest = reached[reached.length - 1];
  return latest
    ? `${latest.status} by ${sliderTime(at, step, calendar)}`
    : null;
}

/**
 * The era the slider is in. An era owns its start but not its end, so at a
 * shared boundary the later era wins. An era's end belongs to it only when no
 * era starts there, as at the end of the last era or before a gap.
 */
export function eraAt(
  eras: readonly GalaxyEra[],
  at: number,
): GalaxyEra | null {
  return (
    eras.find((era) => era.start <= at && at < era.end) ??
    eras.find((era) => era.start <= at && at <= era.end) ??
    null
  );
}

/** The events that are on at the slider's time, to one of its steps. */
export function eventsAt(
  events: readonly GalaxyEvent[],
  at: number,
  step: number,
  calendar: TimelineConfig,
): GalaxyEvent[] {
  const now = nowOnSlider(at, step, calendar);
  return events.filter(
    (event) => event.start <= now.to && now.from <= event.end,
  );
}

/**
 * Slider steps: the largest of 1, 2, or 5 times a power of ten not above a
 * fortieth of the span. In a world with months of its own, a step below a year
 * is a month or a day, as a share of a year; see lib/story-steps.
 */
export function sliderSteps(
  range: { start: number; end: number },
  months: WorldCalendar | null = null,
): {
  small: number;
  large: number;
} {
  const target = (range.end - range.start) / 40;
  if (months && target < 1) {
    const month = 1 / unitsInYear("month", months);
    const day = 1 / unitsInYear("day", months);
    return target >= month / 2
      ? { small: month, large: 1 }
      : { small: day, large: month };
  }
  if (!(target >= 1e-6)) return { small: 1, large: 5 };
  const exponent = Math.floor(Math.log10(target));
  // Math.log10 can round up at an exact power of ten, so the next lower power is a fallback.
  const small = [exponent, exponent - 1]
    .flatMap((e) => [5, 2, 1].map((m) => Number((m * 10 ** e).toPrecision(12))))
    .find((step) => step <= target)!;
  return { small, large: Number((small * 5).toPrecision(12)) };
}

/**
 * The slider year rounded to the slider's small step. Work that only needs
 * the year to a step, such as label placement and the entity browser's
 * counts, reruns once per step while the timeline plays.
 */
export function yearStepFor(year: number, smallStep: number): number {
  return Math.round(year / smallStep) * smallStep;
}
