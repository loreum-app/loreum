import {
  STANDARD_CALENDAR,
  type CalendarMoon,
  type CalendarPart,
  type CalendarSeason,
  type LeapRule,
  type WorldCalendar,
} from "@loreum/references";
import type { CalendarDateChange } from "@loreum/types";
import type { TimelineMode } from "@/lib/timeline-dates";

/*
 * A world's calendar while its author edits it. Dates name months by id, so a
 * new month, season, or moon always takes an id that no other one had.
 */

export interface CalendarDraft {
  calendar: WorldCalendar;
  /**
   * Where the dates of removed months go: a month's id by the id of the
   * removed one, or an empty text to keep only their year.
   */
  moves: Record<string, string>;
}

/** The months that the world's dates name now; null for plain numbers. */
export function currentMonths(
  mode: TimelineMode,
  saved: WorldCalendar | null | undefined,
): WorldCalendar | null {
  return mode === "standard" ? STANDARD_CALENDAR : (saved ?? null);
}

export interface FirstAnswers {
  months: number;
  daysInMonth: number;
  weekdays: number;
}

/** What the three questions are answered with until the author changes them. */
export const FIRST_ANSWERS: FirstAnswers = {
  months: 12,
  daysInMonth: 30,
  weekdays: 7,
};

const numbered = (name: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${name} ${index + 1}`);

/**
 * A calendar from the three questions. A date in one of the world's months now
 * moves to the new month at the same place in the year, while there is one.
 */
export function calendarFromAnswers(
  { months, daysInMonth, weekdays }: FirstAnswers,
  current: WorldCalendar | null,
): CalendarDraft {
  const firstId = current?.nextId ?? 1;
  const parts = numbered("Month", months).map((name, index): CalendarPart => ({
    id: `m${firstId + index}`,
    kind: "month",
    name,
    days: daysInMonth,
    inWeek: true,
  }));
  const moves = (current?.parts ?? []).flatMap(({ id }, index) => {
    const to = parts[index];
    return to ? [[id, to.id] as const] : [];
  });
  return {
    calendar: {
      version: 1,
      nextId: firstId + months,
      parts,
      leap: [],
      week: weekdays
        ? {
            days: numbered("Weekday", weekdays),
            restarts: "never",
            anchor: { date: `1/m${firstId}/1`, weekday: 0 },
          }
        : null,
      seasons: [],
      moons: [],
    },
    moves: Object.fromEntries(moves),
  };
}

/** The three answers that a draft stands for now. */
export function answersOf({ calendar }: CalendarDraft): FirstAnswers {
  const months = calendar.parts.filter(({ kind }) => kind === "month");
  return {
    months: months.length,
    daysInMonth: commonDays(months),
    weekdays: calendar.week?.days.length ?? 0,
  };
}

/** How many days most of the months have; the first such number on a tie. */
function commonDays(months: readonly CalendarPart[]): number {
  const counts = new Map<number, number>();
  for (const { days } of months) counts.set(days, (counts.get(days) ?? 0) + 1);
  const [most] = [...counts].sort(([, a], [, b]) => b - a);
  return most?.[0] ?? FIRST_ANSWERS.daysInMonth;
}

/**
 * The draft with one answer changed. Names stay, and so does the length of a
 * month that differs from the others. Months are added and taken off at the
 * end of the year; `current` is the calendar that the world's dates are in.
 */
export function withAnswer(
  draft: CalendarDraft,
  key: keyof FirstAnswers,
  answer: number,
  current: WorldCalendar | null,
): CalendarDraft {
  const { calendar } = draft;
  const before = answersOf(draft);
  if (key === "weekdays") {
    const days = calendar.week?.days ?? [];
    return {
      ...draft,
      calendar: withWeekdays(
        calendar,
        numbered("Weekday", answer).map((name, index) => days[index] ?? name),
      ),
    };
  }
  if (key === "daysInMonth") {
    const parts = calendar.parts.map((part) =>
      part.kind === "month" && part.days === before.daysInMonth
        ? { ...part, days: answer }
        : part,
    );
    return { ...draft, calendar: { ...calendar, parts } };
  }
  const currentParts = current?.parts ?? [];
  let next = draft;
  for (let count = before.months; count > answer; count -= 1) {
    const last = next.calendar.parts
      .filter(({ kind }) => kind === "month")
      .at(-1)!;
    next = removePart(next, last.id);
  }
  for (let count = before.months; count < answer; count += 1) {
    const added = addPart(next.calendar, "month");
    const { id } = added.parts.at(-1)!;
    const parts = added.parts.map((part) =>
      part.id === id ? { ...part, days: before.daysInMonth } : part,
    );
    // The first of the world's months after all those that have a place in the
    // draft. One that the author took out of the middle stays out.
    const kept = new Set(next.calendar.parts.map((part) => part.id));
    const placed = currentParts.map(
      (part) => kept.has(part.id) || Boolean(next.moves[part.id]),
    );
    const from = currentParts[placed.lastIndexOf(true) + 1]?.id;
    next = {
      calendar: { ...added, parts },
      moves: from ? { ...next.moves, [from]: id } : next.moves,
    };
  }
  return next;
}

/** The real calendar, to change. Its months keep the ids that dates name. */
export function realCalendar(): CalendarDraft {
  return { calendar: structuredClone(STANDARD_CALENDAR), moves: {} };
}

export function addPart(
  calendar: WorldCalendar,
  kind: CalendarPart["kind"],
): WorldCalendar {
  const { nextId, parts } = calendar;
  const isMonth = kind === "month";
  const names = new Set(parts.map(({ name }) => name));
  let number = parts.filter((part) => part.kind === kind).length + 1;
  const word = isMonth ? "Month" : "Festival";
  while (names.has(`${word} ${number}`)) number += 1;
  const part: CalendarPart = {
    id: `${isMonth ? "m" : "x"}${nextId}`,
    kind,
    name: `${word} ${number}`,
    days: isMonth
      ? (parts.filter((other) => other.kind === "month").at(-1)?.days ?? 30)
      : 1,
    inWeek: isMonth,
  };
  return { ...calendar, nextId: nextId + 1, parts: [...parts, part] };
}

export function changePart(
  calendar: WorldCalendar,
  id: string,
  change: Partial<Pick<CalendarPart, "name" | "days" | "inWeek">>,
): WorldCalendar {
  return {
    ...calendar,
    parts: calendar.parts.map((part) =>
      part.id === id ? { ...part, ...change } : part,
    ),
  };
}

export function movePart(
  calendar: WorldCalendar,
  id: string,
  direction: 1 | -1,
): WorldCalendar {
  const parts = [...calendar.parts];
  const from = parts.findIndex((part) => part.id === id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= parts.length) return calendar;
  [parts[from], parts[to]] = [parts[to]!, parts[from]!];
  return { ...calendar, parts };
}

/**
 * Takes a month out, with its leap rules. The known day of the week, when it
 * was in that month, becomes the year's first day; seasons and moons that
 * name the month stay, for the author to change.
 */
export function removePart(
  { calendar, moves }: CalendarDraft,
  id: string,
): CalendarDraft {
  const parts = calendar.parts.filter((part) => part.id !== id);
  const { week } = calendar;
  const lostItsDay = week?.anchor?.date.split("/")[1] === id;
  const first = parts.find(({ inWeek }) => inWeek);
  return {
    calendar: {
      ...calendar,
      parts,
      leap: calendar.leap.filter((rule) => rule.partId !== id),
      week:
        week && lostItsDay && first
          ? { ...week, anchor: { date: `1/${first.id}/1`, weekday: 0 } }
          : week,
    },
    moves: Object.fromEntries(
      Object.entries(moves).map(([from, to]) => [from, to === id ? "" : to]),
    ),
  };
}

export function newLeapRule(calendar: WorldCalendar): LeapRule {
  return {
    partId: calendar.parts.at(-1)?.id ?? "",
    days: 1,
    every: 4,
    except: null,
    unless: null,
    from: 0,
  };
}

export function withWeekdays(
  calendar: WorldCalendar,
  days: string[],
): WorldCalendar {
  if (days.length === 0) return { ...calendar, week: null };
  const { week } = calendar;
  if (!week) {
    const first = calendar.parts.find(({ inWeek }) => inWeek);
    return {
      ...calendar,
      week: {
        days,
        restarts: "never",
        anchor: { date: `1/${first?.id ?? "m1"}/1`, weekday: 0 },
      },
    };
  }
  const { anchor } = week;
  return {
    ...calendar,
    week: {
      ...week,
      days,
      anchor: anchor && {
        ...anchor,
        weekday: Math.min(anchor.weekday, days.length - 1),
      },
    },
  };
}

export function addSeason(calendar: WorldCalendar): WorldCalendar {
  const { nextId, parts, seasons } = calendar;
  const taken = new Set(seasons.map(({ start }) => start.partId));
  const months = parts.filter(({ kind, days }) => kind === "month" && days > 0);
  const start = months.find(({ id }) => !taken.has(id)) ?? months[0];
  const season: CalendarSeason = {
    id: `s${nextId}`,
    name: `Season ${seasons.length + 1}`,
    start: { partId: start?.id ?? "", day: 1 },
  };
  return { ...calendar, nextId: nextId + 1, seasons: [...seasons, season] };
}

export function addMoon(calendar: WorldCalendar): WorldCalendar {
  const { nextId, parts, moons } = calendar;
  const first = parts.find(({ days }) => days > 0);
  const moon: CalendarMoon = {
    id: `o${nextId}`,
    name: `Moon ${moons.length + 1}`,
    color: "#c0c8d8",
    cycleDays: 28,
    fullOn: `1/${first?.id ?? "m1"}/1`,
  };
  return { ...calendar, nextId: nextId + 1, moons: [...moons, moon] };
}

/** The months and days outside months that the draft no longer has. */
export function removedParts(
  current: WorldCalendar | null,
  next: WorldCalendar | null,
): CalendarPart[] {
  const kept = new Set(next?.parts.map(({ id }) => id));
  return (current?.parts ?? []).filter(({ id }) => !kept.has(id));
}

/** The moves as the API takes them, for the months that are gone. */
export function dateChanges(
  current: WorldCalendar | null,
  { calendar, moves }: CalendarDraft,
): CalendarDateChange[] {
  return removedParts(current, calendar).map(({ id }) => ({
    from: id,
    to: moves[id] || null,
  }));
}
