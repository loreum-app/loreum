/** Checks a calendar that comes from outside, such as a request. */

import { referenceKey } from "../reference-key";
import type {
  CalendarMoon,
  CalendarPart,
  CalendarSeason,
  CalendarWeek,
  LeapRule,
  WorldCalendar,
} from "./types";
import { MAX_CALENDAR_YEAR, MAX_YEAR_DAYS } from "./types";
import { readDay, weekdayOf } from "./week";

export const CALENDAR_LIMITS = {
  parts: 60,
  leapRules: 20,
  weekdays: 20,
  seasons: 12,
  moons: 10,
  nameLength: 60,
  /** Of a leap rule's cycle, in years, and of a moon's, in days. */
  cycle: 100_000,
} as const;

export type CalendarCheck =
  | { calendar: WorldCalendar; problems: null }
  | { calendar: null; problems: string[] };

class Problems {
  readonly found: string[] = [];

  add(problem: string): void {
    this.found.push(problem);
  }

  /** A list of objects no longer than `limit`; anything else is a problem. */
  list(value: unknown, what: string, limit: number): Fields[] {
    if (!Array.isArray(value) || value.length > limit) {
      this.add(`${what} must be a list of at most ${limit}.`);
      return [];
    }
    const fields = value.filter(isFields);
    if (fields.length !== value.length) {
      this.add(`Everything in ${what.toLowerCase()} must be an object.`);
    }
    return fields;
  }

  name(value: unknown, what: string): string {
    const name = typeof value === "string" ? value.trim() : "";
    // Commas separate a name from its year, and "/" the parts of stored dates.
    if (
      !name ||
      name.length > CALENDAR_LIMITS.nameLength ||
      /[\p{Cc},/]/u.test(name) ||
      /^[\d\s.-]+$/.test(name)
    ) {
      this.add(
        `${what} needs a name of at most ${CALENDAR_LIMITS.nameLength} characters that isn't only a number and has no comma or slash.`,
      );
    }
    return name;
  }

  whole(value: unknown, what: string, min: number, max: number): number {
    if (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= min &&
      value <= max
    ) {
      return value;
    }
    this.add(`${what} must be a whole number from ${min} to ${max}.`);
    return min;
  }
}

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A calendar with only its known fields, or what is wrong with it in words
 * for its author. Problems that later checks depend on are given first and
 * alone.
 */
export function checkCalendar(input: unknown): CalendarCheck {
  const problems = new Problems();
  const failed = (): CalendarCheck => ({
    calendar: null,
    problems: problems.found,
  });
  if (!isFields(input) || input.version !== 1) {
    problems.add("A calendar must be an object with version 1.");
    return failed();
  }

  const nextId = problems.whole(input.nextId, "nextId", 1, 1_000_000);
  const parts = checkParts(problems, input.parts);
  const calendar: WorldCalendar = {
    version: 1,
    nextId,
    parts,
    leap: checkLeap(problems, input.leap, parts),
    week: null,
    seasons: [],
    moons: [],
  };
  checkYear(problems, calendar);
  if (problems.found.length) return failed();

  calendar.seasons = checkSeasons(problems, input.seasons, parts);
  calendar.moons = checkMoons(problems, input.moons, calendar);
  checkIds(problems, calendar);
  checkNames(problems, calendar);
  calendar.week = checkWeek(problems, input.week, calendar);
  return problems.found.length ? failed() : { calendar, problems: null };
}

function checkParts(problems: Problems, value: unknown): CalendarPart[] {
  return problems
    .list(value, "Months", CALENDAR_LIMITS.parts)
    .map((fields, index) => {
      const what = `Month ${index + 1}`;
      const kind = fields.kind === "outside" ? "outside" : "month";
      if (fields.kind !== kind) {
        problems.add(`${what} must have the kind "month" or "outside".`);
      }
      if (kind === "month" && fields.inWeek === false) {
        problems.add(`${what}: only days outside months can skip the week.`);
      }
      return {
        id: checkId(problems, fields.id, what, kind === "month" ? "m" : "x"),
        kind,
        name: problems.name(fields.name, what),
        days: problems.whole(
          fields.days,
          `The days of ${what.toLowerCase()}`,
          0,
          MAX_YEAR_DAYS,
        ),
        inWeek: kind === "month" || fields.inWeek !== false,
      };
    });
}

function checkId(
  problems: Problems,
  value: unknown,
  what: string,
  letter: string,
): string {
  if (
    typeof value === "string" &&
    new RegExp(`^${letter}[1-9]\\d{0,6}$`).test(value)
  ) {
    return value;
  }
  problems.add(`${what} needs an id of "${letter}" and a number.`);
  return "";
}

function checkLeap(
  problems: Problems,
  value: unknown,
  parts: readonly CalendarPart[],
): LeapRule[] {
  return problems
    .list(value, "Leap rules", CALENDAR_LIMITS.leapRules)
    .map((fields, index) => {
      const what = `Leap rule ${index + 1}`;
      const partId = String(fields.partId);
      if (!parts.some(({ id }) => id === partId)) {
        problems.add(`${what} names a month that isn't in the calendar.`);
      }
      const years = (field: string, value: unknown) =>
        problems.whole(value, `${what}: ${field}`, 2, CALENDAR_LIMITS.cycle);
      const every = years("every", fields.every);
      const except =
        fields.except == null ? null : years("except", fields.except);
      const unless =
        fields.unless == null ? null : years("unless", fields.unless);
      if (except !== null && (except <= every || except % every !== 0)) {
        problems.add(`${what}: "except" must be a multiple of "every".`);
      }
      if (
        unless !== null &&
        (except === null || unless <= except || unless % except !== 0)
      ) {
        problems.add(`${what}: "unless" must be a multiple of "except".`);
      }
      return {
        partId,
        days: problems.whole(fields.days, `${what}: days`, 1, 100),
        every,
        except,
        unless,
        from: problems.whole(
          fields.from ?? 0,
          `${what}: from`,
          -MAX_CALENDAR_YEAR,
          MAX_CALENDAR_YEAR,
        ),
      };
    });
}

function checkYear(problems: Problems, calendar: WorldCalendar): void {
  if (!calendar.parts.some(({ kind, days }) => kind === "month" && days > 0)) {
    problems.add("A calendar needs a month with at least one day.");
  }
  for (const { id, name, days } of calendar.parts) {
    if (days === 0 && !calendar.leap.some((rule) => rule.partId === id)) {
      problems.add(`"${name}" has no days in any year.`);
    }
  }
  const most = [...calendar.parts, ...calendar.leap].reduce(
    (sum, { days }) => sum + days,
    0,
  );
  if (most > MAX_YEAR_DAYS) {
    problems.add(`A year can have at most ${MAX_YEAR_DAYS} days.`);
  }
}

function checkSeasons(
  problems: Problems,
  value: unknown,
  parts: readonly CalendarPart[],
): CalendarSeason[] {
  const starts = new Set<string>();
  return problems
    .list(value ?? [], "Seasons", CALENDAR_LIMITS.seasons)
    .map((fields, index) => {
      const what = `Season ${index + 1}`;
      const start = isFields(fields.start) ? fields.start : {};
      const partId = String(start.partId);
      const day = Number(start.day);
      const part = parts.find(({ id }) => id === partId);
      if (!part || !Number.isInteger(day) || day < 1 || day > part.days) {
        problems.add(`${what} must start on a day that every year has.`);
      }
      if (starts.has(`${partId}/${day}`)) {
        problems.add(`${what} starts on the same day as another season.`);
      }
      starts.add(`${partId}/${day}`);
      return {
        id: checkId(problems, fields.id, what, "s"),
        name: problems.name(fields.name, what),
        start: { partId, day },
      };
    });
}

function checkMoons(
  problems: Problems,
  value: unknown,
  calendar: WorldCalendar,
): CalendarMoon[] {
  return problems
    .list(value ?? [], "Moons", CALENDAR_LIMITS.moons)
    .map((fields, index) => {
      const what = `Moon ${index + 1}`;
      const color = String(fields.color);
      if (!/^#[0-9a-f]{6}$/i.test(color)) {
        problems.add(`${what} needs a color such as #c0c8d8.`);
      }
      const cycleDays = Number(fields.cycleDays);
      if (!(cycleDays >= 1 && cycleDays <= CALENDAR_LIMITS.cycle)) {
        problems.add(
          `${what} needs a cycle of 1 to ${CALENDAR_LIMITS.cycle} days.`,
        );
      }
      const fullOn = String(fields.fullOn);
      if (!readDay(calendar, fullOn)) {
        problems.add(`${what} needs a day on which it was full.`);
      }
      return {
        id: checkId(problems, fields.id, what, "o"),
        name: problems.name(fields.name, what),
        color,
        cycleDays,
        fullOn,
      };
    });
}

/** Ids share one counter, so none can be given out twice. */
function checkIds(problems: Problems, calendar: WorldCalendar): void {
  const seen = new Set<number>();
  for (const { id, name } of [
    ...calendar.parts,
    ...calendar.seasons,
    ...calendar.moons,
  ]) {
    const number = Number(id.slice(1));
    if (seen.has(number)) problems.add(`"${name}" has an id already in use.`);
    if (number >= calendar.nextId) {
      problems.add(`The id of "${name}" must be below nextId.`);
    }
    seen.add(number);
  }
}

/** Months and seasons share typed dates, so no two can have one name. */
function checkNames(problems: Problems, calendar: WorldCalendar): void {
  const seen = new Set<string>();
  for (const { name } of [...calendar.parts, ...calendar.seasons]) {
    const key = referenceKey(name);
    if (seen.has(key)) {
      problems.add(`Two months or seasons are called "${name}".`);
    }
    seen.add(key);
  }
}

function checkWeek(
  problems: Problems,
  value: unknown,
  calendar: WorldCalendar,
): CalendarWeek | null {
  if (value == null) return null;
  const fields = isFields(value) ? value : {};
  const names = Array.isArray(fields.days) ? fields.days : [];
  if (!names.length || names.length > CALENDAR_LIMITS.weekdays) {
    problems.add(
      `A week needs 1 to ${CALENDAR_LIMITS.weekdays} weekdays, given by name.`,
    );
    return null;
  }
  const days = names.map((name, index) =>
    problems.name(name, `Weekday ${index + 1}`),
  );
  if (new Set(days.map(referenceKey)).size !== days.length) {
    problems.add("Two weekdays have the same name.");
  }
  const { restarts } = fields;
  if (restarts === "month" || restarts === "year") {
    return { days, restarts, anchor: null };
  }
  if (restarts !== "never") {
    problems.add('A week restarts "never", or with each "month" or "year".');
    return null;
  }
  const anchor = isFields(fields.anchor) ? fields.anchor : {};
  const week: CalendarWeek = {
    days,
    restarts,
    anchor: {
      date: String(anchor.date),
      weekday: problems.whole(
        anchor.weekday,
        "The known day's weekday",
        0,
        days.length - 1,
      ),
    },
  };
  const day = readDay(calendar, week.anchor!.date);
  if (!day || weekdayOf({ ...calendar, week }, day) === null) {
    problems.add("A week needs one day whose weekday is known.");
  }
  return week;
}
