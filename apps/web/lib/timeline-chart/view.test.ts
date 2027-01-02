import { describe, expect, it } from "vitest";
import { chartCalendar, eraRange, type ChartCalendar } from "./calendar";
import {
  axisTicks,
  clampView,
  fitView,
  timelineDomain,
  valueAt,
  xOf,
  zoomAround,
} from "./view";

const starWars = chartCalendar({
  timelineMode: "custom",
  timelineStart: -35,
  timelineEnd: 36,
  timelineLabelPrefix: null,
  timelineLabelSuffix: " ABY",
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: " BBY",
  timelineZeroSide: "after",
});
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

function day(year: number, month: number, date: number): number {
  return new Date(year, month - 1, date).getTime();
}

describe("zoomAround", () => {
  it("keeps the position under the pointer in place", () => {
    const view = { start: -40, end: 40 };
    const zoomed = zoomAround(view, 0.5, 20);
    expect(zoomed).toEqual({ start: -10, end: 30 });
    expect(xOf(20, view, 800)).toBe(600);
    expect(xOf(20, zoomed, 800)).toBe(600);
  });
});

describe("valueAt", () => {
  it("is the inverse of xOf", () => {
    expect(valueAt(600, { start: -40, end: 40 }, 800)).toBe(20);
  });
});

describe("clampView", () => {
  const domain = { start: -40, end: 40 };

  it("never zooms in past the minimum span", () => {
    expect(clampView({ start: 0, end: 0.5 }, domain, starWars)).toEqual({
      start: -0.5,
      end: 1,
    });
  });

  it("never zooms out past the domain plus 15%", () => {
    expect(clampView({ start: -400, end: 400 }, domain, starWars)).toEqual({
      start: -46,
      end: 46,
    });
  });

  it("stops panning a quarter of the window past the end of the domain", () => {
    expect(clampView({ start: 100, end: 120 }, domain, starWars)).toEqual({
      start: 25,
      end: 45,
    });
  });
});

describe("axisTicks", () => {
  it("labels custom ticks with the world's labels on both sides of zero", () => {
    expect(axisTicks({ start: -12, end: 12 }, 360, starWars)).toEqual([
      { value: -10, label: "10 BBY", zero: false },
      { value: -5, label: "5 BBY", zero: false },
      { value: 0, label: "0 ABY", zero: true },
      { value: 5, label: "5 ABY", zero: false },
      { value: 10, label: "10 ABY", zero: false },
    ]);
  });

  it("puts standard ticks on calendar years when the window spans decades", () => {
    expect(
      axisTicks(
        { start: day(2039, 6, 1), end: day(2061, 1, 1) },
        400,
        standard,
      ),
    ).toEqual([
      { value: day(2040, 1, 1), label: "2040", zero: false },
      { value: day(2045, 1, 1), label: "2045", zero: false },
      { value: day(2050, 1, 1), label: "2050", zero: false },
      { value: day(2055, 1, 1), label: "2055", zero: false },
      { value: day(2060, 1, 1), label: "2060", zero: false },
    ]);
  });

  it("puts standard ticks on months when the window spans a few months", () => {
    expect(
      axisTicks(
        { start: day(2040, 1, 15), end: day(2040, 4, 15) },
        900,
        standard,
      ),
    ).toEqual([
      { value: day(2040, 2, 1), label: "Feb 2040", zero: false },
      { value: day(2040, 3, 1), label: "Mar 2040", zero: false },
      { value: day(2040, 4, 1), label: "Apr 2040", zero: false },
    ]);
  });
});

describe("an era past the edges of the chart", () => {
  /** The ticks of a chart that shows the whole of one era. */
  const ticksOf = (
    startDate: number,
    endDate: number,
    calendar: ChartCalendar,
  ) => {
    const range = eraRange({ startDate, endDate }, calendar);
    const view = clampView(
      fitView(range, calendar),
      timelineDomain([range], calendar, 0),
      calendar,
    );
    return axisTicks(view, 800, calendar).map(({ label }) => label);
  };

  it("has ticks from the first year the standard chart draws", () => {
    expect(ticksOf(-300_000, 2000, standard)).toEqual([
      "-250000",
      "-200000",
      "-150000",
      "-100000",
      "-50000",
      "0",
    ]);
  });

  it("has ticks over the whole chart when both ends are past it", () => {
    expect(ticksOf(-65_000_000, 65_000_000, standard)).toEqual([
      "-250000",
      "-200000",
      "-150000",
      "-100000",
      "-50000",
      "0",
      "50000",
      "100000",
      "150000",
      "200000",
      "250000",
    ]);
  });

  it("has ticks in a custom calendar whose values are too large to count", () => {
    expect(ticksOf(1e17, 1e17 + 10, starWars)).toEqual([
      "999999999999 ABY",
      "1000000000000 ABY",
    ]);
  });
});
