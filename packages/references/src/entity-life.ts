/**
 * When an entity's life starts and ends, ages computed from those positions,
 * and the overlap rule for memberships. Positions are era years (fractional,
 * UTC) in standard calendars and the world's own values in custom ones.
 */

import { referenceKey } from "./reference-key";

export type CalendarMode = "standard" | "custom";

/** A span of positions; null means open on that side. */
export interface Period {
  start: number | null;
  end: number | null;
}

/** Status labels that mark where an entity's existence starts and ends, in spec order. */
export const LIFE_START_LABELS = [
  "Alive",
  "Born",
  "Created",
  "Built",
  "Founded",
  "Formed",
  "Established",
] as const;
export const LIFE_END_LABELS = [
  "Deceased",
  "Dead",
  "Died",
  "Destroyed",
  "Dissolved",
  "Disbanded",
] as const;

const START_KEYS = new Set(LIFE_START_LABELS.map(referenceKey));
const END_KEYS = new Set(LIFE_END_LABELS.map(referenceKey));

export function lifeLabelKind(status: string): "start" | "end" | null {
  const key = referenceKey(status);
  if (START_KEYS.has(key)) return "start";
  if (END_KEYS.has(key)) return "end";
  return null;
}

/** Whether a period includes position `at`; both ends are inclusive. */
export function holdsAt(period: Period, at: number): boolean {
  return (
    (period.start === null || period.start <= at) &&
    (period.end === null || at <= period.end)
  );
}

const DAY_MS = 86_400_000;

// Same arithmetic as eraYearToMs in apps/api/src/timeline/era-calendar.ts,
// which this package can't import: start of the year plus the fraction of
// that year's length.
function startOfYear(year: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, 0, 1);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

function eraYearToDate(year: number): Date {
  const whole = Math.floor(year);
  const start = startOfYear(whole);
  const ms = start + (year - whole) * (startOfYear(whole + 1) - start);
  return new Date(Math.round(ms / DAY_MS) * DAY_MS);
}

/**
 * Whole years from `start` to `at`, rounded down. Standard calendars compare
 * calendar dates (to the nearest day), so a birthday later in the year isn't
 * counted yet; custom calendars take the plain difference.
 */
export function ageBetween(
  start: number,
  at: number,
  mode: CalendarMode,
): number {
  if (mode === "custom") return Math.floor(Number((at - start).toFixed(6)));
  const from = eraYearToDate(start);
  const to = eraYearToDate(at);
  const beforeAnniversary =
    to.getUTCMonth() < from.getUTCMonth() ||
    (to.getUTCMonth() === from.getUTCMonth() &&
      to.getUTCDate() < from.getUTCDate());
  return (
    to.getUTCFullYear() - from.getUTCFullYear() - (beforeAnniversary ? 1 : 0)
  );
}

/** The kind of age an entity type has: characters and organizations only. */
export function ageKind(type: string): "character" | "organization" | null {
  if (type === "CHARACTER") return "character";
  if (type === "ORGANIZATION") return "organization";
  return null;
}

export interface AgeValue {
  kind: "character" | "organization";
  years: number;
  /** True after the final end, the one no later return undoes; `years` stops there. */
  ended: boolean;
  /** The end's date as displayed, set when `ended`. */
  endDate: string | null;
  /**
   * Set between an end and the return that undoes it, such as a character
   * who dies in 4 ABY and returns in 8 ABY, read at 6 ABY. `years` keeps
   * counting from the start; `date` is the end's date as displayed.
   */
  endBeforeReturn?: { date: string | null };
}

/**
 * The age at position `at`, or null when there is nothing to show: the kind
 * has no age wording, the life has no start, or `at` is before it. The age
 * counts from the start and stops only at the final end, one no later return
 * undoes. Between an end and its return the age keeps counting and notes the
 * end.
 */
export function ageAtPosition(
  life: {
    start: number | null;
    end: number | null;
    endDate: string | null;
    deaths?: { at: number; date: string | null; until: number | null }[];
  },
  kind: "character" | "organization" | null,
  at: number,
  mode: CalendarMode,
): AgeValue | null {
  if (kind === null || life.start === null || at < life.start) return null;
  const deaths =
    life.deaths ??
    (life.end === null
      ? []
      : [{ at: life.end, date: life.endDate, until: null }]);
  const final = deaths.find((d) => d.until === null && at > d.at);
  if (final) {
    return {
      kind,
      years: ageBetween(life.start, final.at, mode),
      ended: true,
      endDate: final.date,
    };
  }
  const age: AgeValue = {
    kind,
    years: ageBetween(life.start, at, mode),
    ended: false,
    endDate: null,
  };
  const undone = deaths.find(
    (d) => d.until !== null && at > d.at && at < d.until,
  );
  if (undone) age.endBeforeReturn = { date: undone.date };
  return age;
}

function years(count: number): string {
  return `${count} ${count === 1 ? "year" : "years"}`;
}

/**
 * The note for an end that a later return undoes, such as "died 4 ABY", or
 * null when the age has none. ageText appends it; a caller that words the
 * age itself can place it.
 */
export function endBeforeReturnText(age: AgeValue): string | null {
  if (!age.endBeforeReturn) return null;
  const { date } = age.endBeforeReturn;
  if (age.kind === "organization") {
    return date ? `dissolved ${date}` : "dissolved";
  }
  return date ? `died ${date}` : "dead";
}

function countingAgeText(age: AgeValue): string {
  if (age.kind === "organization") {
    if (age.ended) {
      return age.years === 0
        ? "dissolved within a year"
        : `dissolved after ${years(age.years)}`;
    }
    return age.years === 0
      ? "founded less than a year earlier"
      : `founded ${years(age.years)} earlier`;
  }
  if (age.ended) {
    const at = age.years === 0 ? "under a year old" : `at ${age.years}`;
    return `died ${at}${age.endDate ? `, in ${age.endDate}` : ""}`;
  }
  return age.years === 0 ? "under a year old" : `age ${age.years}`;
}

/** The age in words, such as "age 22", "died at 45, in 4 ABY", or "age 30, died 4 ABY". */
export function ageText(age: AgeValue): string {
  const note = endBeforeReturnText(age);
  const text = countingAgeText(age);
  return note ? `${text}, ${note}` : text;
}

/**
 * Whether two periods overlap, with open ends as -infinity and +infinity.
 * Periods that only touch (one ends where the other starts) don't overlap.
 */
export function periodsOverlap(a: Period, b: Period): boolean {
  const aStartsBeforeBEnds =
    a.start === null || b.end === null || a.start < b.end;
  const bStartsBeforeAEnds =
    b.start === null || a.end === null || b.start < a.end;
  return aStartsBeforeBEnds && bStartsBeforeAEnds;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Pairs of membership ids that overlap for the same source and target, each
 * pair and the list sorted by id. Other relationship kinds are ignored.
 */
export function findMembershipOverlaps(
  rels: readonly {
    id: string;
    kind: string;
    sourceEntityId: string;
    targetEntityId: string;
    period: Period;
  }[],
): [string, string][] {
  const byPair = new Map<string, (typeof rels)[number][]>();
  for (const rel of rels) {
    if (rel.kind !== "membership") continue;
    const key = JSON.stringify([rel.sourceEntityId, rel.targetEntityId]);
    byPair.set(key, [...(byPair.get(key) ?? []), rel]);
  }
  const overlaps: [string, string][] = [];
  for (const group of byPair.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        if (!periodsOverlap(group[i]!.period, group[j]!.period)) continue;
        const [x, y] = [group[i]!.id, group[j]!.id].sort(compareIds);
        overlaps.push([x!, y!]);
      }
    }
  }
  return overlaps.sort(
    (p, q) => compareIds(p[0], q[0]) || compareIds(p[1], q[1]),
  );
}
