/**
 * When an entity's life starts and ends, ages computed from those positions,
 * and the overlap rule for memberships. Positions are era years (fractional,
 * UTC) in standard calendars and the world's own values in custom ones.
 */

import {
  plainYears,
  STANDARD_CALENDAR,
  yearsBetween,
  type Moment,
  type WorldCalendar,
  type YearCount,
} from "./calendar";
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
  if (mode === "custom") return plainYears(start, at);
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
  ended: boolean;
  /** The end's date as displayed, set when `ended`. */
  endDate: string | null;
  /** The end's date names a day, so it reads "on" that day. */
  endsOnDay?: true;
  /** The dates don't tell whether the last birthday has passed. */
  approximate?: true;
}

/**
 * The age at position `at`, or null when there is nothing to show: the kind
 * has no age wording, the life has no start, or `at` is before it. After an
 * end the age stops there, until a return that undid the end; from then it
 * counts on from the start.
 */
export function ageAtPosition(
  life: {
    start: number | null;
    end: number | null;
    endDate: string | null;
    deaths?: {
      at: number;
      date: string | null;
      onDay?: true;
      until: number | null;
    }[];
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
      : [{ at: life.end, date: life.endDate, onDay: undefined, until: null }]);
  // Dead at `at`: after an end and before the return that undid it, if any.
  const death = deaths.find(
    (d) => at > d.at && (d.until === null || at < d.until),
  );
  if (death) {
    return {
      kind,
      years: ageBetween(life.start, death.at, mode),
      ended: true,
      endDate: death.date,
      ...(death.onDay && { endsOnDay: true }),
    };
  }
  return {
    kind,
    years: ageBetween(life.start, at, mode),
    ended: false,
    endDate: null,
  };
}

/** A life by when things happened, which can be less exact than a day. */
export interface LifeInTime {
  start: Moment | null;
  /** Each death, until a return undid it (null for none). */
  deaths: readonly { at: Moment; date: string | null; until: Moment | null }[];
}

/**
 * The age at a moment, by the rules of ageAtPosition. A life goes on until the
 * last day its end can be, and is counted from the first day its start can be.
 * `months` are those of a custom calendar, null when it has none.
 */
export function ageAtMoment(
  life: LifeInTime,
  kind: "character" | "organization" | null,
  at: Moment,
  { mode, months }: { mode: CalendarMode; months: WorldCalendar | null },
): AgeValue | null {
  const { start } = life;
  if (kind === null || start === null || at.last < start.first) return null;
  const death = life.deaths.find(
    (d) => at.first > d.at.last && (!d.until || at.first < d.until.first),
  );
  const counted = yearsLived(start, death?.at ?? at, mode, months);
  return {
    kind,
    years: Math.max(0, counted.years),
    ended: death !== undefined,
    endDate: death?.date ?? null,
    ...(death && namesADay(death.at) && { endsOnDay: true }),
    ...(counted.approximate && { approximate: true }),
  };
}

/** Whether a moment was written as a day, such as "14 February 2031". */
export function namesADay(at: Moment): boolean {
  return at.written?.precision === "day";
}

/** The end of an age in a sentence: "in 4 ABY", or "on 14 February 2031". */
export function ageEndText(age: AgeValue): string {
  return `${age.endsOnDay ? "on" : "in"} ${age.endDate}`;
}

function yearsLived(
  from: Moment,
  to: Moment,
  mode: CalendarMode,
  months: WorldCalendar | null,
): YearCount {
  const calendar = mode === "standard" ? STANDARD_CALENDAR : months;
  return calendar
    ? yearsBetween(calendar, from, to)
    : { years: plainYears(from.first, to.first), approximate: false };
}

function years(count: number): string {
  return `${count} ${count === 1 ? "year" : "years"}`;
}

export function ageText(age: AgeValue): string {
  const about = age.approximate ? "about " : "";
  if (age.kind === "organization") {
    if (age.ended) {
      return age.years === 0
        ? "dissolved within a year"
        : `dissolved after ${about}${years(age.years)}`;
    }
    return age.years === 0
      ? "founded less than a year earlier"
      : `founded ${about}${years(age.years)} earlier`;
  }
  if (age.ended) {
    const at = age.years === 0 ? "under a year old" : `at ${about}${age.years}`;
    return `died ${at}${age.endDate ? `, ${ageEndText(age)}` : ""}`;
  }
  return age.years === 0 ? "under a year old" : `age ${about}${age.years}`;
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
