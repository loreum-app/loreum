import {
  ageAtPosition,
  ageKind,
  ageText,
  endBeforeReturnText,
  lifeLabelKind,
} from "@loreum/references";
import type { GalaxyEntity, GalaxyEra, GalaxyEvent } from "@loreum/types";
import {
  formatEraBound,
  timelineMode,
  type TimelineConfig,
} from "@/lib/timeline-dates";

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
): string | null {
  const age = ageAtPosition(
    entity.life,
    ageKind(entity.type),
    at,
    timelineMode(calendar),
  );
  if (age === null) return null;
  // The note for a death a later return undoes goes after the slider year:
  // "Age 30 in 6 ABY, died 4 ABY".
  const note = endBeforeReturnText(age);
  const text = capitalized(ageText({ ...age, endBeforeReturn: undefined }));
  const withNote = (line: string) => (note ? `${line}, ${note}` : line);
  if (age.kind === "character") {
    return age.ended
      ? text
      : withNote(`${text} in ${formatEraBound(at, calendar)}`);
  }
  if (!age.ended) {
    return withNote(`${text}, in ${formatEraBound(at, calendar)}`);
  }
  return age.endDate ? `${text}, in ${age.endDate}` : text;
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
): string | null {
  const moment = formatEraBound(at, calendar);
  if (entity.life.start !== null && entity.life.start > at) {
    return `${NOT_YET[entity.type]} in ${moment}`;
  }
  const reached = entity.statuses.filter(
    (s) =>
      s.position <= at &&
      !(
        s.position === entity.life.start && lifeLabelKind(s.status) === "start"
      ),
  );
  const latest = reached[reached.length - 1];
  return latest ? `${latest.status} by ${moment}` : null;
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

/** The events whose span comes within `tolerance` of the slider year. */
export function eventsAt(
  events: readonly GalaxyEvent[],
  at: number,
  tolerance: number,
): GalaxyEvent[] {
  return events.filter(
    (event) => event.start - tolerance <= at && at <= event.end + tolerance,
  );
}

/** Slider steps: the largest of 1, 2, or 5 times a power of ten not above a fortieth of the span. */
export function sliderSteps(range: { start: number; end: number }): {
  small: number;
  large: number;
} {
  const target = (range.end - range.start) / 40;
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
