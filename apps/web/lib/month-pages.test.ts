import { describe, expect, it } from "vitest";
import type { WorldCalendar } from "@loreum/references";
import { hundredDays } from "./calendar-test-fixtures";
import {
  blocksOf,
  pageBeside,
  pageInYear,
  pagesOfYear,
  pageWith,
  rowsOf,
} from "./month-pages";

const names = (months: WorldCalendar) =>
  pagesOfYear(months, 1182).map((page) =>
    blocksOf(page).map(({ part, from, to }) => `${part.name} ${from}-${to}`),
  );

describe("the pages of a year", () => {
  it("show a day outside months with the month before it", () => {
    expect(names(hundredDays)).toEqual([
      ["Thaw 1-30"],
      ["Highsun 1-30", "Starday 1-1"],
      ["Frostfall 1-39"],
    ]);
  });

  it("show days that open the year with its first month", () => {
    const [thaw, highsun, starday, frostfall] = hundredDays.parts;
    expect(
      names({
        ...hundredDays,
        parts: [starday!, thaw!, highsun!, frostfall!],
      })[0],
    ).toEqual(["Starday 1-1", "Thaw 1-30"]);
  });

  it("divide a very long month", () => {
    const [thaw] = hundredDays.parts;
    expect(names({ ...hundredDays, parts: [{ ...thaw!, days: 250 }] })).toEqual(
      [["Thaw 1-100"], ["Thaw 101-200"], ["Thaw 201-250"]],
    );
  });
});

describe("turning pages", () => {
  const frostfall = pageWith(hundredDays, {
    year: -1,
    partId: "m4",
    day: 39,
  });

  it("goes from the last month of the year before 0 to year 0", () => {
    const next = pageBeside(hundredDays, frostfall, 1)!;
    expect([next.year, next.main.part.name]).toEqual([0, "Thaw"]);
  });

  it("keeps the month when only the year changes", () => {
    const page = pageInYear(hundredDays, frostfall, 1182);
    expect([page.year, page.main.part.name]).toEqual([1182, "Frostfall"]);
  });
});

describe("a month's rows", () => {
  it("start on the first day's weekday and end with empty cells", () => {
    // A week that never restarts: 1 Thaw is a Marketday, the third weekday.
    const months: WorldCalendar = {
      ...hundredDays,
      week: {
        days: hundredDays.week!.days,
        restarts: "never",
        anchor: { date: "1182/m1/1", weekday: 2 },
      },
    };
    const page = pagesOfYear(months, 1182)[0]!;
    const rows = rowsOf(months, 1182, page.main).map((row) =>
      row.map((day) => day?.day ?? null),
    );
    expect(rows[0]).toEqual([null, null, 1, 2, 3]);
    expect(rows.at(-1)).toEqual([29, 30, null, null, null]);
  });
});
