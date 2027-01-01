/**
 * A world's invented calendar: how a year is divided, and what repeats across
 * years. The design is docs/superpowers/specs/2026-12-24-invented-calendars.md.
 *
 * Part, season, and moon ids are never reused inside a calendar, so dates
 * that name them survive renames and reordering.
 */
export interface WorldCalendar {
  version: 1;
  /** The number the next new id gets; every id in use is below it. */
  nextId: number;
  /** The year in order: months, and days that belong to no month. */
  parts: CalendarPart[];
  leap: LeapRule[];
  week: CalendarWeek | null;
  seasons: CalendarSeason[];
  moons: CalendarMoon[];
}

export interface CalendarPart {
  /** "m" and a number for a month, "x" and a number for days outside months. */
  id: string;
  kind: "month" | "outside";
  name: string;
  /** Days in a common year. A part with 0 exists only in its leap years. */
  days: number;
  /** Whether its days have weekdays. Always true for a month. */
  inWeek: boolean;
}

/**
 * Adds `days` to the end of a part every `every` years, except every
 * `except`, unless every `unless`, counted from the year `from`.
 */
export interface LeapRule {
  partId: string;
  days: number;
  every: number;
  except: number | null;
  unless: number | null;
  from: number;
}

export interface CalendarWeek {
  /** The weekdays in order. */
  days: string[];
  /** When the week starts again at its first day, whatever came before. */
  restarts: "never" | "month" | "year";
  /**
   * A day and the index of its weekday, for a week that never restarts; null
   * for one that does.
   */
  anchor: { date: string; weekday: number } | null;
}

export interface CalendarSeason {
  id: string;
  name: string;
  /** Its first day, which every year has. It ends where the next one starts. */
  start: { partId: string; day: number };
}

export interface CalendarMoon {
  id: string;
  name: string;
  /** #rrggbb */
  color: string;
  /** Days from one full moon to the next; can have decimals. */
  cycleDays: number;
  /** A day at whose middle the moon was full. */
  fullOn: string;
}

/** One day of a calendar. `day` counts from 1 inside its part. */
export interface CalendarDay {
  year: number;
  partId: string;
  day: number;
}

/** A date as exactly as its author wrote it. */
export type WrittenDate =
  | { precision: "year"; year: number }
  | { precision: "season"; year: number; seasonId: string }
  | { precision: "part"; year: number; partId: string }
  | ({ precision: "day" } & CalendarDay);

/** What a world writes around its year numbers. */
export interface YearLabels {
  prefix: string | null;
  suffix: string | null;
  /**
   * Used for values below zero when either is set; such a value is then
   * written as its absolute value ("19 BBY" for -19).
   */
  beforeZeroPrefix: string | null;
  beforeZeroSuffix: string | null;
  /** The side whose labels 0 takes when before-zero labels are set. */
  zeroSide: "before" | "after";
}

/** The most days a year can have, leap days included. */
export const MAX_YEAR_DAYS = 10_000;

/** Years further from 0 than this can't be divided into days. */
export const MAX_CALENDAR_YEAR = 10_000_000;
