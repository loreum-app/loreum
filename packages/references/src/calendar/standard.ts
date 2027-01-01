/**
 * The real-world calendar in the shape of an invented one. Worlds that use it
 * store exact dates as ISO text, and a month or a year as the start of one:
 * "2040-03" or "2040".
 */

import type { WorldCalendar, WrittenDate } from "./types";
import { readWritten } from "./written";

const MONTH_DAYS: [string, number][] = [
  ["January", 31],
  ["February", 28],
  ["March", 31],
  ["April", 30],
  ["May", 31],
  ["June", 30],
  ["July", 31],
  ["August", 31],
  ["September", 30],
  ["October", 31],
  ["November", 30],
  ["December", 31],
];

export const STANDARD_CALENDAR: WorldCalendar = {
  version: 1,
  nextId: 13,
  parts: MONTH_DAYS.map(([name, days], index) => ({
    id: `m${index + 1}`,
    kind: "month",
    name,
    days,
    inWeek: true,
  })),
  leap: [
    { partId: "m2", days: 1, every: 4, except: 100, unless: 400, from: 0 },
  ],
  week: {
    days: [
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ],
    restarts: "never",
    // 1 January 1970 was a Thursday.
    anchor: { date: "1970/m1/1", weekday: 3 },
  },
  seasons: [],
  moons: [],
};

const ISO = /^(-?\d{4,6})(?:-(\d{2})(?:-(\d{2}))?)?$/;

/** The date an ISO text stands for: a year, a month, or a day. */
export function readIso(text: string): WrittenDate | null {
  const match = ISO.exec(text);
  if (!match) return null;
  const parts = [
    String(Number(match[1]) + 0),
    match[2] && `m${Number(match[2])}`,
    match[3] && String(Number(match[3])),
  ];
  return readWritten(STANDARD_CALENDAR, parts.filter(Boolean).join("/"));
}

function isoYear(year: number): string {
  return `${year < 0 ? "-" : ""}${String(Math.abs(year)).padStart(4, "0")}`;
}

/** A date of the real-world calendar as ISO text, as exact as it is. */
export function isoText(
  date: Exclude<WrittenDate, { precision: "season" }>,
): string {
  if (date.precision === "year") return isoYear(date.year);
  const month = `${isoYear(date.year)}-${date.partId.slice(1).padStart(2, "0")}`;
  return date.precision === "part"
    ? month
    : `${month}-${String(date.day).padStart(2, "0")}`;
}
