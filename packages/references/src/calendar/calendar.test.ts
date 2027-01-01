import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  STANDARD_CALENDAR,
  certainlyOverlap,
  checkCalendar,
  dayAtPosition,
  dayFromNumber,
  dayNumber,
  daysOf,
  endsBeforeStart,
  isoText,
  mayBeAfter,
  moonOn,
  pointAt,
  positionOfDay,
  positionOfWritten,
  readIso,
  readTypedDate,
  readWritten,
  shiftWritten,
  spanOf,
  storedMoment,
  weekdayOf,
  writtenLabel,
  writtenText,
  yearLabel,
  yearLayout,
  yearsBetween,
  type CalendarDay,
  type ShiftUnit,
  type WorldCalendar,
  type WrittenDate,
  type YearLabels,
} from ".";

function month(number: number, name: string, days = 30) {
  return {
    id: `m${number}`,
    kind: "month" as const,
    name,
    days,
    inWeek: true,
  };
}

/**
 * Twelve months of 30 days, a one-day festival after the sixth, and a leap
 * day after the twelfth in 1182, 1186, and so on. A common year has 361 days
 * and a leap year 362. The festival has no weekday.
 */
const CALENDAR: WorldCalendar = {
  version: 1,
  nextId: 30,
  parts: [
    month(1, "Thaw"),
    month(2, "Seedfall"),
    month(3, "Rainwane"),
    month(4, "Bloom"),
    month(5, "Highsun"),
    month(6, "Goldgrass"),
    { id: "x20", kind: "outside", name: "Midyear", days: 1, inWeek: false },
    month(7, "Harvest"),
    month(8, "Redleaf"),
    month(9, "Mistmoon"),
    month(10, "Firstsnow"),
    month(11, "Frostfall"),
    month(12, "Deepwinter"),
    { id: "x21", kind: "outside", name: "Starnight", days: 0, inWeek: true },
  ],
  leap: [
    { partId: "x21", days: 1, every: 4, except: null, unless: null, from: 2 },
  ],
  week: {
    days: ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"],
    restarts: "never",
    anchor: { date: "1182/m1/1", weekday: 2 },
  },
  seasons: [
    { id: "s22", name: "Winter", start: { partId: "m11", day: 1 } },
    { id: "s23", name: "Summer", start: { partId: "m5", day: 1 } },
  ],
  moons: [
    {
      id: "o24",
      name: "Pale",
      color: "#c0c8d8",
      cycleDays: 28,
      fullOn: "1182/m1/10",
    },
  ],
};

const NO_LABELS: YearLabels = {
  prefix: null,
  suffix: null,
  beforeZeroPrefix: null,
  beforeZeroSuffix: null,
  zeroSide: "after",
};
const TWO_SIDED: YearLabels = {
  ...NO_LABELS,
  suffix: " AF",
  beforeZeroSuffix: " BF",
};

function written(text: string, calendar = CALENDAR): WrittenDate {
  const date = readWritten(calendar, text);
  assert.ok(date, `${text} is not a date of the calendar`);
  return date;
}

function day(text: string, calendar = CALENDAR): CalendarDay {
  const date = written(text, calendar);
  assert.equal(date.precision, "day");
  return daysOf(calendar, date).first;
}

const moment = (text: string) => {
  const date = written(text);
  return { ...spanOf(CALENDAR, date), written: date };
};

/** A calendar with one long year, to test the most days a year can have. */
const LONG_YEAR: WorldCalendar = {
  ...CALENDAR,
  parts: [month(1, "First", 9_900), month(2, "Second", 99)],
  leap: [{ partId: "m2", days: 1, every: 3, except: 9, unless: 27, from: 1 }],
  week: null,
  seasons: [],
  moons: [],
};

describe("positions of days", () => {
  it("places a day at its year plus the share of the year before it", () => {
    // 14 Frostfall is day 315 of 362: ten months, the festival, 13 days.
    assert.equal(positionOfDay(CALENDAR, day("1182/m11/14")), 1182.867403);
    assert.equal(positionOfDay(CALENDAR, day("1182/m1/1")), 1182);
    // 1183 is a common year of 361 days.
    assert.equal(positionOfDay(CALENDAR, day("1183/m11/14")), 1183.869806);
  });

  it("places days of years before zero in the order they pass", () => {
    const positions = [
      "-19/m1/1",
      "-19/m11/14",
      "-18/m1/1",
      "-1/m12/30",
      "0",
    ].map((text) => positionOfWritten(CALENDAR, written(text)));
    assert.deepEqual(
      positions,
      [...positions].sort((a, b) => a - b),
    );
    assert.equal(positions[0], -19);
    assert.equal(positions[4], 0);
  });

  for (const [name, calendar] of [
    ["a calendar with a festival and leap days", CALENDAR],
    ["the real-world calendar", STANDARD_CALENDAR],
    ["the longest year", LONG_YEAR],
  ] as const) {
    it(`reads every day back from its position and number in ${name}`, () => {
      const years = [
        -10_000_000, -9_999_999, -1183, -401, -400, -101, -100, -5, -4, -3, -2,
        -1, 0, 1, 2, 3, 4, 27, 28, 100, 400, 1182, 1900, 2000, 9_999_999,
        10_000_000,
      ];
      for (const year of years) {
        let last = -Infinity;
        for (const { part, days } of yearLayout(calendar, year).parts) {
          for (let number = 1; number <= days; number++) {
            const date = { year, partId: part.id, day: number };
            const position = positionOfDay(calendar, date);
            // deepEqual on each of 200,000 days would dominate the test.
            const back = dayAtPosition(calendar, position)!;
            const counted = dayFromNumber(calendar, dayNumber(calendar, date));
            for (const found of [back, counted]) {
              if (
                found.year !== year ||
                found.partId !== part.id ||
                found.day !== number
              ) {
                assert.deepEqual(found, date);
              }
            }
            assert.ok(position > last, `${year}/${part.id}/${number}`);
            last = position;
          }
        }
        assert.ok(last < year + 1);
      }
    });
  }

  it("gives consecutive days consecutive numbers across years", () => {
    for (const calendar of [CALENDAR, LONG_YEAR]) {
      let next = dayNumber(calendar, {
        year: -30,
        partId: calendar.parts[0]!.id,
        day: 1,
      });
      for (let year = -30; year <= 30; year++) {
        for (const { part, days } of yearLayout(calendar, year).parts) {
          for (let number = 1; number <= days; number++) {
            const date = { year, partId: part.id, day: number };
            assert.equal(dayNumber(calendar, date), next++);
          }
        }
      }
    }
    assert.equal(dayNumber(CALENDAR, day("0/m1/1")), 0);
  });

  it("agrees with Date about the real-world calendar", () => {
    const epoch = dayNumber(STANDARD_CALENDAR, {
      year: 1970,
      partId: "m1",
      day: 1,
    });
    const date = new Date(0);
    date.setUTCFullYear(-820, 0, 1);
    for (
      ;
      date.getUTCFullYear() < 2420;
      date.setUTCDate(date.getUTCDate() + 13)
    ) {
      const days = date.getTime() / 86_400_000;
      const found = dayFromNumber(STANDARD_CALENDAR, epoch + days);
      assert.deepEqual(found, {
        year: date.getUTCFullYear(),
        partId: `m${date.getUTCMonth() + 1}`,
        day: date.getUTCDate(),
      });
      // Date counts weekdays from Sunday, the calendar from Monday.
      assert.equal(
        weekdayOf(STANDARD_CALENDAR, found),
        (date.getUTCDay() + 6) % 7,
      );
    }
  });

  it("gives a year too far away no days", () => {
    assert.equal(dayAtPosition(CALENDAR, 10_000_001), null);
    assert.equal(readWritten(CALENDAR, "10000001"), null);
    assert.equal(readWritten(CALENDAR, "-10000001/m1"), null);
  });

  it("keeps a number just below a year in that year", () => {
    assert.deepEqual(dayAtPosition(CALENDAR, 1182.99999), day("1182/x21/1"));
  });
});

describe("leap rules", () => {
  it("adds leap days every, except, and unless, on both sides of zero", () => {
    const leapYears = (from: number, to: number) => {
      const found: number[] = [];
      for (let year = from; year <= to; year++) {
        if (yearLayout(LONG_YEAR, year).days === 10_000) found.push(year);
      }
      return found;
    };
    // Every 3 years from 1, except every 9 (1, 10, 19), unless every 27 (1).
    assert.deepEqual(
      leapYears(-12, 28),
      [-11, -5, -2, 1, 4, 7, 13, 16, 22, 25, 28],
    );
  });

  it("has a day outside months only in leap years", () => {
    assert.equal(readWritten(CALENDAR, "1183/x21/1"), null);
    assert.equal(readWritten(CALENDAR, "1183/x21"), null);
    assert.deepEqual(written("1186/x21"), written("1186/x21/1"));
  });

  it("adds up two rules on one month", () => {
    const calendar: WorldCalendar = {
      ...LONG_YEAR,
      parts: [month(1, "Only", 10)],
      leap: [
        {
          partId: "m1",
          days: 1,
          every: 2,
          except: null,
          unless: null,
          from: 0,
        },
        {
          partId: "m1",
          days: 5,
          every: 3,
          except: null,
          unless: null,
          from: 0,
        },
      ],
    };
    const days = [0, 1, 2, 3, 6].map((year) => yearLayout(calendar, year).days);
    assert.deepEqual(days, [16, 10, 11, 15, 16]);
    assert.equal(dayNumber(calendar, { year: 6, partId: "m1", day: 1 }), 73);
  });
});

describe("written dates", () => {
  it("reads and writes the same text", () => {
    for (const text of [
      "1182",
      "-19",
      "0",
      "1182/s22",
      "-19/m11",
      "1182/m11/14",
      "1182/x20/1",
    ]) {
      assert.equal(writtenText(written(text)), text);
    }
  });

  it("refuses text that names no date of the calendar", () => {
    for (const text of [
      "",
      "1182.5",
      "1182/",
      "1182/m13",
      "1182/m11/0",
      "1182/m11/31",
      "1182/s22/1",
      "1182/s9",
      "1182/o24",
      "+1182",
      " 1182",
    ]) {
      assert.equal(readWritten(CALENDAR, text), null, text);
    }
  });

  it("reaches from the first to the last day a date can mean", () => {
    const spans = [
      "1182",
      "1183",
      "1182/m11",
      "1182/s23",
      "1182/s22",
      "1182/m11/14",
    ].map((text) => {
      const { first, last } = daysOf(CALENDAR, written(text));
      return [first, last].map((d) => `${d.year}/${d.partId}/${d.day}`);
    });
    assert.deepEqual(spans, [
      ["1182/m1/1", "1182/x21/1"],
      ["1183/m1/1", "1183/m12/30"],
      ["1182/m11/1", "1182/m11/30"],
      ["1182/m5/1", "1182/m10/30"],
      // Winter is named by the year it begins in.
      ["1182/m11/1", "1183/m4/30"],
      ["1182/m11/14", "1182/m11/14"],
    ]);
  });

  it("lets a single season last until it starts again", () => {
    const calendar = { ...CALENDAR, seasons: [CALENDAR.seasons[0]!] };
    assert.deepEqual(
      daysOf(calendar, written("1182/s22", calendar)).last,
      day("1183/m10/30"),
    );
  });
});

describe("stored dates", () => {
  it("counts the written text while it agrees with the number", () => {
    assert.deepEqual(
      storedMoment(CALENDAR, 1182.867403, "1182/m11/14"),
      moment("1182/m11/14"),
    );
  });

  it("falls back to the number when another release changed it alone", () => {
    assert.deepEqual(
      storedMoment(CALENDAR, 1183.867403, "1182/m11/14"),
      pointAt(1183.867403),
    );
  });

  it("reads a plain number as one point, with or without months", () => {
    assert.deepEqual(storedMoment(CALENDAR, 1182, null), pointAt(1182));
    assert.deepEqual(storedMoment(null, 1182, "1182/m11"), pointAt(1182));
    assert.equal(storedMoment(CALENDAR, null, "1182"), null);
  });
});

describe("comparing dates", () => {
  it("hides a written date that may be after a written limit", () => {
    const limit = moment("1182/m11/14");
    assert.equal(mayBeAfter(moment("1182"), limit), true);
    assert.equal(mayBeAfter(moment("1182/m11"), limit), true);
    assert.equal(mayBeAfter(moment("1182/m10"), limit), false);
    assert.equal(mayBeAfter(moment("1182/m11/14"), limit), false);
    assert.equal(mayBeAfter(moment("1182/m11/15"), limit), true);
    assert.equal(mayBeAfter(moment("1182/m11/15"), moment("1182")), false);
  });

  it("compares a plain number by position, as in a world without months", () => {
    assert.equal(mayBeAfter(pointAt(1182), moment("1182/m11/14")), false);
    assert.equal(mayBeAfter(pointAt(1183), moment("1182/m11/14")), true);
    assert.equal(mayBeAfter(moment("1182"), pointAt(1182)), false);
    assert.equal(mayBeAfter(moment("1182/m1/2"), pointAt(1182)), true);
    assert.equal(mayBeAfter(pointAt(1182), pointAt(1182)), false);
  });

  it("refuses a period only when it certainly ends before it starts", () => {
    const start = moment("1182/m11/14");
    assert.equal(endsBeforeStart(start, moment("1182")), false);
    assert.equal(endsBeforeStart(start, moment("1182/m10")), true);
    assert.equal(endsBeforeStart(pointAt(1182), pointAt(1182)), false);
  });

  it("finds an overlap only when it is certain", () => {
    const until = (text: string) => ({ start: null, end: moment(text) });
    const since = (text: string) => ({ start: moment(text), end: null });
    assert.equal(certainlyOverlap(until("1182"), since("1182")), false);
    assert.equal(certainlyOverlap(until("1182/m11"), since("1182")), false);
    assert.equal(certainlyOverlap(until("1183"), since("1182")), true);
    assert.equal(
      certainlyOverlap(until("1182/m11/14"), since("1182/m11/14")),
      false,
    );
  });
});

describe("years between dates", () => {
  const between = (from: string, to: string) =>
    yearsBetween(CALENDAR, moment(from), moment(to));

  it("counts anniversaries by month and day, across leap years", () => {
    assert.deepEqual(between("1182/m11/14", "1200/m11/13"), {
      years: 17,
      approximate: false,
    });
    assert.deepEqual(between("1182/m11/14", "1200/m11/14"), {
      years: 18,
      approximate: false,
    });
    assert.deepEqual(between("-19/m2/1", "3/m2/1"), {
      years: 22,
      approximate: false,
    });
  });

  it("counts a leap-day birthday once the day has passed", () => {
    assert.equal(between("1182/x21/1", "1183/m12/30").years, 0);
    assert.equal(between("1182/x21/1", "1184/m1/1").years, 1);
  });

  it("is approximate only when the last anniversary can't be placed", () => {
    assert.deepEqual(between("1182", "1200/m11/14"), {
      years: 18,
      approximate: true,
    });
    assert.deepEqual(between("1182/m11", "1200/m3/1"), {
      years: 17,
      approximate: false,
    });
    assert.deepEqual(between("1182", "1200"), {
      years: 18,
      approximate: false,
    });
  });

  it("counts a whole plain number as its year", () => {
    assert.deepEqual(yearsBetween(CALENDAR, pointAt(1182), pointAt(1200)), {
      years: 18,
      approximate: false,
    });
    assert.deepEqual(
      yearsBetween(CALENDAR, pointAt(1182), moment("1200/m11/14")),
      { years: 18, approximate: true },
    );
  });
});

describe("weekdays", () => {
  const weekday = (text: string, calendar = CALENDAR) =>
    weekdayOf(calendar, day(text, calendar));

  it("runs on without a break and skips days outside the week", () => {
    assert.equal(weekday("1182/m1/1"), 2);
    assert.equal(weekday("1182/m1/7"), 0);
    const before = weekday("1182/m6/30")!;
    assert.equal(weekday("1182/x20/1"), null);
    assert.equal(weekday("1182/m7/1"), (before + 1) % 8);
  });

  it("follows on over every year boundary, leap days and years before zero included", () => {
    for (let year = -9; year <= 9; year++) {
      const { parts } = yearLayout(CALENDAR, year);
      const last = parts.filter(({ days }) => days > 0).at(-1)!;
      const end = weekdayOf(CALENDAR, {
        year,
        partId: last.part.id,
        day: last.days,
      })!;
      assert.equal(weekday(`${year + 1}/m1/1`), (end + 1) % 8, `${year}`);
    }
  });

  it("restarts with each month or each year", () => {
    const restarting = (restarts: "month" | "year"): WorldCalendar => ({
      ...CALENDAR,
      week: { days: CALENDAR.week!.days, restarts, anchor: null },
    });
    const monthly = restarting("month");
    assert.equal(weekday("1182/m1/1", monthly), 0);
    assert.equal(weekday("1182/m2/1", monthly), 0);
    assert.equal(weekday("1182/m2/10", monthly), 1);
    // The leap day goes on from the 30 days of the month before it.
    assert.equal(weekday("1182/x21/1", monthly), 6);
    const yearly = restarting("year");
    assert.equal(weekday("-19/m1/1", yearly), 0);
    assert.equal(weekday("1182/m2/1", yearly), 6);
    // 180 days before it, without the festival.
    assert.equal(weekday("1182/m7/1", yearly), 4);
  });

  it("gives no weekday in a calendar without a week", () => {
    assert.equal(weekday("1182/m1/1", { ...CALENDAR, week: null }), null);
  });
});

describe("moons", () => {
  const moon = CALENDAR.moons[0]!;
  const phase = (text: string) => moonOn(CALENDAR, moon, day(text))!.phase;

  it("names the phase of a day", () => {
    assert.deepEqual(
      [
        "1182/m1/3",
        "1182/m1/9",
        "1182/m1/10",
        "1182/m1/11",
        "1182/m1/17",
        "1182/m1/20",
        "1182/m1/24",
        "1182/m1/26",
        "1182/m2/8",
      ].map(phase),
      [
        "first quarter",
        "waxing gibbous",
        "full",
        "waning gibbous",
        "last quarter",
        "waning crescent",
        "new",
        "waxing crescent",
        "full",
      ],
    );
  });

  it("is full once in each cycle, before and after the known full moon", () => {
    const uneven = { ...moon, cycleDays: 29.530588 };
    const known = dayNumber(CALENDAR, day(moon.fullOn));
    const count = (from: number, days: number) => {
      const found = { new: 0, full: 0 };
      for (let number = from; number < from + days; number++) {
        const on = moonOn(CALENDAR, uneven, dayFromNumber(CALENDAR, number))!;
        if (on.phase === "new" || on.phase === "full") found[on.phase]++;
        assert.ok(on.cycle >= 0 && on.cycle < 1);
      }
      return found;
    };
    // 200 cycles of 29.530588 days are 5906.1 days.
    assert.deepEqual(count(known, 5906), { new: 200, full: 200 });
    assert.deepEqual(count(known - 5906, 5906), { new: 200, full: 200 });
  });

  it("keeps its cycle in years far from the known full moon", () => {
    const far = dayNumber(CALENDAR, day("9999999/m1/1"));
    const phases = Array.from(
      { length: 28 },
      (_, index) =>
        moonOn(CALENDAR, moon, dayFromNumber(CALENDAR, far + index))!.phase,
    );
    assert.equal(phases.filter((name) => name === "full").length, 1);
    assert.equal(phases.filter((name) => name === "new").length, 1);
  });
});

describe("labels", () => {
  const label = (text: string, labels: YearLabels) =>
    writtenLabel(CALENDAR, written(text), labels);

  it("writes a date no more exactly than it was written", () => {
    const labels = { ...NO_LABELS, suffix: " AR" };
    assert.deepEqual(
      ["1182", "1182/s22", "1182/m11", "1182/m11/14", "1182/x20/1"].map(
        (text) => label(text, labels),
      ),
      [
        "1182 AR",
        "Winter 1182 AR",
        "Frostfall 1182 AR",
        "14 Frostfall 1182 AR",
        "Midyear 1182 AR",
      ],
    );
  });

  it("puts a comma before a year that starts with words", () => {
    const labels = { ...NO_LABELS, prefix: "Year " };
    assert.equal(label("1182/m11/14", labels), "14 Frostfall, Year 1182");
    assert.equal(label("1182", labels), "Year 1182");
  });

  it("labels each side of zero", () => {
    assert.equal(label("-19/m11/14", TWO_SIDED), "14 Frostfall 19 BF");
    assert.equal(label("0/m1", TWO_SIDED), "Thaw 0 AF");
    assert.equal(
      label("0/m1", { ...TWO_SIDED, zeroSide: "before" }),
      "Thaw 0 BF",
    );
  });

  it("labels plain numbers as the timeline always has", () => {
    assert.deepEqual(
      [1182, 1182.55, -0.01, 0, -19, -18.5].map((value) =>
        yearLabel(value, TWO_SIDED),
      ),
      ["1182 AF", "1182.6 AF", "0 BF", "0 AF", "19 BF", "18.5 BF"],
    );
    assert.equal(yearLabel(-19, NO_LABELS), "-19");
  });
});

describe("typed dates", () => {
  const read = (text: string, labels = NO_LABELS) => {
    const date = readTypedDate(CALENDAR, labels, text);
    return date && writtenText(date);
  };

  it("reads the forms people type", () => {
    for (const [text, expected] of [
      ["1182", "1182"],
      ["-19", "-19"],
      ["Frostfall 1182", "1182/m11"],
      ["winter 1182", "1182/s22"],
      ["14 Frostfall 1182", "1182/m11/14"],
      ["  14th   frostfall,  1182 ", "1182/m11/14"],
      ["Frostfall 14, 1182", "1182/m11/14"],
      ["Frostfall 14 1182", "1182/m11/14"],
      ["Midyear 1182", "1182/x20/1"],
      ["14 Frost 1182", "1182/m11/14"],
      ["1182/m11/14", "1182/m11/14"],
    ]) {
      assert.equal(read(text!), expected, text!);
    }
  });

  it("refuses text that is not one date of the calendar", () => {
    for (const text of [
      "",
      "Frostfall",
      "31 Frostfall 1182",
      "14 Winter 1182",
      "Fr 1182",
      "14 Marchember 1182",
      "1182.5",
      "Starnight 1183",
      "Frostfall 14",
    ]) {
      const date = read(text);
      // "Frostfall 14" is the month in the year 14.
      assert.equal(date, text === "Frostfall 14" ? "14/m11" : null, text);
    }
  });

  it("doesn't guess between two names that start alike", () => {
    const calendar = {
      ...CALENDAR,
      parts: [month(1, "Frostfall"), month(2, "Frostmoon")],
    };
    assert.equal(readTypedDate(calendar, NO_LABELS, "3 Frost 1182"), null);
    assert.deepEqual(readTypedDate(calendar, NO_LABELS, "3 Frostm 1182"), {
      precision: "day",
      year: 1182,
      partId: "m2",
      day: 3,
    });
  });

  it("prefers a whole name that starts with a number or contains another", () => {
    const calendar = {
      ...CALENDAR,
      parts: [month(1, "Kings"), month(2, "3 Kings"), month(3, "Kings Rest")],
    };
    const id = (text: string) => {
      const date = readTypedDate(calendar, NO_LABELS, text);
      return date && writtenText(date);
    };
    assert.equal(id("3 Kings 1182"), "1182/m2");
    assert.equal(id("3 Kings Rest 1182"), "1182/m3/3");
    assert.equal(id("4 3 Kings 1182"), "1182/m2/4");
  });

  it("reads back every label it writes", () => {
    const labelled: YearLabels[] = [
      NO_LABELS,
      TWO_SIDED,
      { ...TWO_SIDED, zeroSide: "before" },
      { ...NO_LABELS, prefix: "Year " },
      { ...NO_LABELS, prefix: "Year ", beforeZeroPrefix: "Before " },
      { ...NO_LABELS, suffix: " of the 3rd Age" },
    ];
    for (const labels of labelled) {
      for (const text of [
        "1182",
        "-19",
        "0",
        "-1/m1",
        "1182/s22",
        "0/m11/14",
        "1182/m11/14",
        "-19/x20/1",
      ]) {
        const label = writtenLabel(CALENDAR, written(text), labels);
        assert.equal(read(label, labels), text, label);
      }
    }
  });

  it("refuses year 0 on the side that doesn't have it", () => {
    assert.equal(read("0 BF", TWO_SIDED), null);
    assert.equal(read("0 AF", { ...TWO_SIDED, zeroSide: "before" }), null);
  });
});

describe("moving dates", () => {
  const moved = (text: string, amount: number, unit: ShiftUnit) => {
    const date = shiftWritten(CALENDAR, written(text), amount, unit);
    return date && writtenText(date);
  };

  it("moves by whole units and keeps how exact the date is", () => {
    assert.equal(moved("1182", 3, "year"), "1185");
    assert.equal(moved("1182/s22", -2, "year"), "1180/s22");
    assert.equal(moved("1182/m11", 3, "month"), "1183/m2");
    assert.equal(moved("1182/m2/14", -3, "month"), "1181/m11/14");
    assert.equal(moved("1182/m12/30", 2, "day"), "1183/m1/1");
    assert.equal(moved("0/m1/1", -1, "day"), "-1/m12/30");
  });

  it("doesn't move a date by a unit finer than it is", () => {
    assert.equal(moved("1182", 1, "month"), null);
    assert.equal(moved("1182/s22", 1, "month"), null);
    assert.equal(moved("1182/m11", 1, "day"), null);
  });

  it("keeps to days that exist", () => {
    const standard = (text: string, amount: number, unit: ShiftUnit) =>
      isoText(
        shiftWritten(STANDARD_CALENDAR, readIso(text)!, amount, unit) as never,
      );
    assert.equal(standard("2040-01-31", 1, "month"), "2040-02-29");
    assert.equal(standard("2040-02-29", 1, "year"), "2041-02-28");
    // A leap day outside months moves to the day before it in a common year.
    assert.equal(moved("1182/x21/1", 1, "year"), "1183/m12/30");
    assert.equal(moved("1182/x21/1", 4, "year"), "1186/x21/1");
  });

  it("counts months from days outside them in both directions", () => {
    assert.equal(moved("1182/x20/1", 1, "month"), "1182/m7/1");
    assert.equal(moved("1182/x20/1", -1, "month"), "1182/m6/1");
  });

  it("doesn't leave the years that have days", () => {
    assert.equal(moved("10000000/m1/1", 1, "year"), null);
  });
});

describe("the real-world calendar", () => {
  it("reads and writes ISO text as exactly as it was written", () => {
    for (const text of [
      "2040",
      "2040-03",
      "2040-03-05",
      "0099-12-31",
      "-0044-03-15",
      "2040-02-29",
    ]) {
      assert.equal(isoText(readIso(text) as never), text);
    }
  });

  it("refuses ISO text for days that don't exist", () => {
    for (const text of [
      "2041-02-29",
      "2040-13",
      "2040-00",
      "2040-3",
      "2040-04-31",
      "12",
    ]) {
      assert.equal(readIso(text), null, text);
    }
  });
});

describe("checking a calendar", () => {
  const problemsOf = (change: object) =>
    checkCalendar({ ...structuredClone(CALENDAR), ...change }).problems;

  it("accepts a calendar and drops fields it doesn't know", () => {
    assert.deepEqual(
      checkCalendar({ ...structuredClone(CALENDAR), extra: 1 }),
      { calendar: CALENDAR, problems: null },
    );
    assert.equal(checkCalendar(STANDARD_CALENDAR).problems, null);
    assert.equal(checkCalendar(LONG_YEAR).problems, null);
  });

  it("refuses something that isn't a calendar", () => {
    for (const input of [null, [], "calendar", {}, { version: 2 }]) {
      assert.deepEqual(checkCalendar(input).problems, [
        "A calendar must be an object with version 1.",
      ]);
    }
  });

  it("says what is wrong with the months", () => {
    assert.deepEqual(problemsOf({ parts: [], leap: [] }), [
      "A calendar needs a month with at least one day.",
    ]);
    assert.deepEqual(problemsOf({ leap: [] }), [
      '"Starnight" has no days in any year.',
    ]);
    assert.deepEqual(
      problemsOf({
        parts: [month(1, "Long", 10_000), month(2, "More", 1)],
        leap: [],
      }),
      ["A year can have at most 10000 days."],
    );
  });

  it("refuses names that make typed dates ambiguous", () => {
    const named = (name: string) =>
      problemsOf({
        parts: CALENDAR.parts.map((part) =>
          part.id === "m2" ? { ...part, name } : part,
        ),
      });
    assert.deepEqual(named("  WINTER "), [
      'Two months or seasons are called "Winter".',
    ]);
    for (const name of ["12", "", "a/b", "One, Two", "x".repeat(61)]) {
      assert.equal(named(name)?.length, 1, name);
    }
  });

  it("refuses ids that are used twice or not given out yet", () => {
    assert.deepEqual(problemsOf({ nextId: 25 }), null);
    assert.deepEqual(problemsOf({ nextId: 24 }), [
      'The id of "Pale" must be below nextId.',
    ]);
    assert.deepEqual(
      problemsOf({ moons: [{ ...CALENDAR.moons[0]!, id: "o22" }] }),
      ['"Pale" has an id already in use.'],
    );
  });

  it("refuses leap rules whose exceptions never meet them", () => {
    const rule = CALENDAR.leap[0]!;
    assert.deepEqual(problemsOf({ leap: [{ ...rule, except: 10 }] }), [
      'Leap rule 1: "except" must be a multiple of "every".',
    ]);
    assert.deepEqual(problemsOf({ leap: [{ ...rule, unless: 400 }] }), [
      'Leap rule 1: "unless" must be a multiple of "except".',
    ]);
  });

  it("refuses known days that the calendar lacks", () => {
    assert.deepEqual(
      problemsOf({ moons: [{ ...CALENDAR.moons[0]!, fullOn: "1182/m1" }] }),
      ["Moon 1 needs a day on which it was full."],
    );
    // The festival has no weekday to know.
    for (const date of ["1182/m1/31", "1182/x20/1"]) {
      assert.deepEqual(
        problemsOf({
          week: { ...CALENDAR.week!, anchor: { date, weekday: 0 } },
        }),
        ["A week needs one day whose weekday is known."],
      );
    }
  });

  it("refuses a season that some years don't have a start for", () => {
    const start = { partId: "x21", day: 1 };
    assert.deepEqual(
      problemsOf({ seasons: [{ ...CALENDAR.seasons[0]!, start }] }),
      ["Season 1 must start on a day that every year has."],
    );
  });
});
