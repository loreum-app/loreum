import { describe, expect, it } from "vitest";
import { hundredDaysChart } from "@/lib/calendar-test-fixtures";
import type { TimelineConfig } from "@/lib/timeline-dates";
import {
  chartCalendar,
  durationLabel,
  eventPlacement,
  formatPlacement,
  fromSidedValue,
  YEAR_ZERO_OFFSET,
  hasBeforeZeroLabels,
  placementPatch,
  placementFade,
  shiftDate,
  snapDate,
  snapUnit,
  stretchedEraRange,
  toSidedValue,
  withKind,
  zeroSideLabel,
  type SnapUnit,
} from "./calendar";

const starWarsConfig: TimelineConfig = {
  timelineMode: "custom",
  timelineStart: -35,
  timelineEnd: 36,
  timelineLabelPrefix: null,
  timelineLabelSuffix: " ABY",
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: " BBY",
  timelineZeroSide: "after",
};
const starWars = chartCalendar(starWarsConfig);
const standard = chartCalendar({
  timelineMode: "standard",
  timelineStart: null,
  timelineEnd: null,
  timelineLabelPrefix: null,
  timelineLabelSuffix: null,
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: null,
  timelineZeroSide: "after",
});

/** Local midnight of a day, as the chart stores standard dates. */
function day(year: number, month: number, date: number): number {
  return new Date(year, month - 1, date).getTime();
}

const YEAR_MS = 365.2425 * 86_400_000;

describe("eventPlacement", () => {
  it("reads a custom event with no end as a point", () => {
    expect(
      eventPlacement(
        { date: "19 BBY", endDate: null, dateValue: -19, endDateValue: null },
        starWars,
      ),
    ).toEqual({ start: -19, end: null });
  });

  it("reads a custom span whose end equals its start as a point", () => {
    expect(
      eventPlacement(
        { date: "0 ABY", endDate: "0 ABY", dateValue: 0, endDateValue: 0 },
        starWars,
      ),
    ).toEqual({ start: 0, end: null });
  });

  it("reads a standard span from its ISO dates in local time", () => {
    expect(
      eventPlacement({ date: "2040-03-05", endDate: "2041-01-01" }, standard),
    ).toEqual({ start: day(2040, 3, 5), end: day(2041, 1, 1) });
  });

  it("gives no placement to a standard event whose date is not ISO", () => {
    expect(
      eventPlacement({ date: "Third Age", endDate: null }, standard),
    ).toBeNull();
  });
});

describe("formatPlacement", () => {
  it("labels custom dates on both sides of zero with the world's labels", () => {
    expect(formatPlacement({ start: -19, end: 4 }, starWars)).toBe(
      "19 BBY to 4 ABY",
    );
  });

  it("labels standard dates as calendar dates", () => {
    expect(
      formatPlacement({ start: day(2040, 3, 5), end: null }, standard),
    ).toBe("Mar 5, 2040");
  });
});

describe("placementPatch", () => {
  it("saves a custom span as values with labels written from them", () => {
    expect(placementPatch({ start: -22, end: -19 }, starWars)).toEqual({
      date: "22 BBY",
      dateValue: -22,
      endDate: "19 BBY",
      endDateValue: -19,
    });
  });

  it("clears the end of a custom event saved as a point", () => {
    expect(placementPatch({ start: 4, end: null }, starWars)).toEqual({
      date: "4 ABY",
      dateValue: 4,
      endDate: null,
      endDateValue: null,
    });
  });

  it("saves standard dates as ISO dates and leaves the values alone", () => {
    expect(
      placementPatch(
        { start: day(2040, 3, 5), end: day(2040, 7, 1) },
        standard,
      ),
    ).toEqual({ date: "2040-03-05", endDate: "2040-07-01" });
  });
});

describe("snapUnit", () => {
  it("moves custom events by whole values, or tenths for finer steps", () => {
    expect([
      snapUnit(starWars, 70, false),
      snapUnit(starWars, 70, true),
    ]).toEqual(["whole", "tenth"]);
  });

  it("moves standard events by years, months, or days as the window narrows, one unit finer with Alt", () => {
    const spans = [YEAR_MS * 10, YEAR_MS, YEAR_MS / 12];
    expect(spans.map((span) => snapUnit(standard, span, false))).toEqual([
      "year",
      "month",
      "day",
    ]);
    expect(spans.map((span) => snapUnit(standard, span, true))).toEqual([
      "month",
      "day",
      "day",
    ]);
  });

  it("moves events by the chosen unit at every zoom, one unit finer with Alt", () => {
    const spans = [YEAR_MS * 10, YEAR_MS / 12];
    expect(
      spans.map((span) => snapUnit(standard, span, false, "month")),
    ).toEqual(["month", "month"]);
    expect(
      spans.map((span) => snapUnit(standard, span, true, "month")),
    ).toEqual(["day", "day"]);
    expect(snapUnit(starWars, 70, false, "tenth")).toBe("tenth");
  });

  it("follows the zoom when the calendar has no such unit", () => {
    expect(snapUnit(starWars, 70, false, "day")).toBe("whole");
    expect(snapUnit(standard, YEAR_MS, false, "tenth")).toBe("month");
  });
});

describe("shiftDate", () => {
  const shifted = (
    value: number,
    ...drag: [number, SnapUnit, ReturnType<typeof chartCalendar>]
  ) => shiftDate({ value, written: null }, ...drag).value;

  it("moves a day of an invented calendar into the next month", () => {
    expect(
      shiftDate(
        { value: 1182.29, written: "1182/m1/30" },
        0.02,
        "day",
        hundredDaysChart,
      ),
    ).toEqual({ value: 1182.31, written: "1182/m2/2" });
  });

  it("moves a date known to the month by whole months, though days are finer", () => {
    expect(
      shiftDate(
        { value: 1182.3, written: "1182/m2" },
        0.3,
        "day",
        hundredDaysChart,
      ),
    ).toEqual({ value: 1182.61, written: "1182/m4" });
  });

  it("rounds a custom drag to whole values", () => {
    expect(shifted(-19, 2.6, "whole", starWars)).toBe(-16);
  });

  it("rounds a finer custom drag to tenths", () => {
    expect(shifted(-19, 0.26, "tenth", starWars)).toBe(-18.7);
  });

  it("moves a standard date by whole months and keeps the day of the month", () => {
    expect(
      shifted(day(2040, 3, 5), (YEAR_MS / 12) * 2.2, "month", standard),
    ).toBe(day(2040, 5, 5));
  });

  it("moves 31 January by a month to the end of February", () => {
    expect(shifted(day(2041, 1, 31), YEAR_MS / 12, "month", standard)).toBe(
      day(2041, 2, 28),
    );
  });

  it("moves a standard date by whole years", () => {
    expect(shifted(day(2040, 3, 5), -YEAR_MS * 2.4, "year", standard)).toBe(
      day(2038, 3, 5),
    );
  });
});

describe("snapDate", () => {
  it("snaps a click to the start of the year, month, or day under it", () => {
    const at = day(2040, 3, 5) + 15 * 3_600_000;
    expect([
      snapDate(at, "year", standard).value,
      snapDate(at, "month", standard).value,
      snapDate(at, "day", standard).value,
    ]).toEqual([day(2040, 1, 1), day(2040, 3, 1), day(2040, 3, 5)]);
  });

  it("snaps a click to the month of an invented calendar", () => {
    expect(snapDate(1182.75, "month", hundredDaysChart)).toEqual({
      value: 1182.61,
      written: "1182/m4",
    });
  });

  it("snaps a custom click to the nearest whole value", () => {
    expect(snapDate(-18.6, "whole", starWars).value).toBe(-19);
  });
});

describe("placementFade", () => {
  it("fades a date known to the month from its first to its last day", () => {
    const fade = placementFade(
      { start: 1182.61, end: null, startWritten: "1182/m4" },
      hundredDaysChart,
    )!;
    expect(fade.startsBy).toBeCloseTo(1183, 6);
    expect(fade.endsFrom).toBe(1182.61);
    expect(fade.end).toBeCloseTo(1183, 6);
  });

  it("draws exact days and plain numbers without fading", () => {
    expect(
      placementFade(
        { start: 1182.61, end: 1182.7, startWritten: "1182/m4/1" },
        hundredDaysChart,
      ),
    ).toBeNull();
  });
});

describe("withKind", () => {
  it("makes a custom point into a span one value long", () => {
    expect(withKind({ start: -19, end: null }, "span", starWars)).toEqual({
      start: -19,
      end: -18,
    });
  });

  it("makes a standard point into a span one year long", () => {
    expect(
      withKind({ start: day(2040, 3, 5), end: null }, "span", standard),
    ).toEqual({ start: day(2040, 3, 5), end: day(2041, 3, 5) });
  });

  it("makes a span into a point at its start", () => {
    expect(withKind({ start: -22, end: -19 }, "point", starWars)).toEqual({
      start: -22,
      end: null,
    });
  });
});

describe("durationLabel", () => {
  it("gives a point no duration", () => {
    expect(durationLabel({ start: 0, end: null }, starWars)).toBeNull();
  });

  it("counts a custom span in years", () => {
    expect(
      [
        { start: -1, end: 0 },
        { start: -22, end: -19 },
        { start: 0, end: 2.5 },
      ].map((placement) => durationLabel(placement, starWars)),
    ).toEqual(["Lasts 1 year", "Lasts 3 years", "Lasts 2.5 years"]);
  });

  it("counts a standard span in days, months, or years by its length", () => {
    expect(
      [
        { start: day(2040, 3, 5), end: day(2040, 3, 6) },
        { start: day(2040, 3, 5), end: day(2040, 4, 20) },
        { start: day(2040, 3, 5), end: day(2040, 9, 5) },
        { start: day(2040, 3, 5), end: day(2041, 3, 5) },
        { start: day(2040, 3, 5), end: day(2043, 9, 5) },
      ].map((placement) => durationLabel(placement, standard)),
    ).toEqual([
      "Lasts 1 day",
      "Lasts 46 days",
      "Lasts 6 months",
      "Lasts 1 year",
      "Lasts 3.5 years",
    ]);
  });
});

describe("stretchedEraRange", () => {
  it("grows a custom era exactly to an event dragged past its end", () => {
    expect(
      stretchedEraRange(
        { startDate: -19, endDate: 0 },
        [
          { start: -10, end: null },
          { start: -2, end: 3.5 },
        ],
        starWars,
      ),
    ).toEqual({ start: -19, end: 3.5 });
  });

  it("grows a standard era to the whole years of its events", () => {
    expect(
      stretchedEraRange(
        { startDate: 2040, endDate: 2071 },
        [{ start: day(2038, 9, 14), end: day(2071, 3, 5) }],
        standard,
      ),
    ).toEqual({ start: day(2038, 1, 1), end: day(2072, 1, 1) });
  });

  it("leaves an era that already contains its events as it is", () => {
    expect(
      stretchedEraRange(
        { startDate: 2040, endDate: 2071 },
        [{ start: day(2050, 1, 1), end: null }],
        standard,
      ),
    ).toEqual({ start: day(2040, 1, 1), end: day(2071, 1, 1) });
  });
});

describe("sided values", () => {
  it("splits values into a distance from zero and a side, with zero after it", () => {
    expect([-22, -0.5, 0, 4].map((v) => toSidedValue(v, starWars))).toEqual([
      { magnitude: 22, side: "before" },
      { magnitude: 0.5, side: "before" },
      { magnitude: 0, side: "after" },
      { magnitude: 4, side: "after" },
    ]);
  });

  it("puts zero before it when the world counts year 0 before zero", () => {
    const zeroBefore = chartCalendar({
      ...starWarsConfig,
      timelineZeroSide: "before",
    });
    expect([-22, 0, 4].map((v) => toSidedValue(v, zeroBefore))).toEqual([
      { magnitude: 22, side: "before" },
      { magnitude: 0, side: "before" },
      { magnitude: 4, side: "after" },
    ]);
  });

  it("joins a distance and a side back into a signed value", () => {
    expect(
      [
        { magnitude: 22, side: "before" as const },
        { magnitude: 0.5, side: "before" as const },
        { magnitude: 0, side: "before" as const },
        { magnitude: 0, side: "after" as const },
        { magnitude: 4, side: "after" as const },
      ].map((sided) => fromSidedValue(sided, starWars)),
    ).toEqual([-22, -0.5, -YEAR_ZERO_OFFSET, 0, 4]);
  });

  it("reaches year 0 on both sides of zero and reads each back as a distance of 0", () => {
    const zeroBefore = chartCalendar({
      ...starWarsConfig,
      timelineZeroSide: "before",
    });
    expect([
      fromSidedValue({ magnitude: 0, side: "before" }, starWars),
      fromSidedValue({ magnitude: 0, side: "after" }, starWars),
      fromSidedValue({ magnitude: 0, side: "before" }, zeroBefore),
      fromSidedValue({ magnitude: 0, side: "after" }, zeroBefore),
    ]).toEqual([-YEAR_ZERO_OFFSET, 0, 0, YEAR_ZERO_OFFSET]);
    expect(
      [-YEAR_ZERO_OFFSET, 0, YEAR_ZERO_OFFSET].map((v) =>
        toSidedValue(v, starWars),
      ),
    ).toEqual([
      { magnitude: 0, side: "before" },
      { magnitude: 0, side: "after" },
      { magnitude: YEAR_ZERO_OFFSET, side: "after" },
    ]);
    expect(
      [-YEAR_ZERO_OFFSET, 0, YEAR_ZERO_OFFSET].map((v) =>
        toSidedValue(v, zeroBefore),
      ),
    ).toEqual([
      { magnitude: YEAR_ZERO_OFFSET, side: "before" },
      { magnitude: 0, side: "before" },
      { magnitude: 0, side: "after" },
    ]);
  });

  it("names each side with the calendar's labels", () => {
    expect([
      zeroSideLabel("before", starWars),
      zeroSideLabel("after", starWars),
    ]).toEqual(["BBY", "ABY"]);
  });

  it("uses sided values only for custom calendars with before-zero labels", () => {
    const noBeforeZero = chartCalendar({
      ...starWarsConfig,
      timelineBeforeZeroSuffix: null,
    });
    expect([
      hasBeforeZeroLabels(starWars),
      hasBeforeZeroLabels(noBeforeZero),
      hasBeforeZeroLabels(standard),
    ]).toEqual([true, false, false]);
  });
});
