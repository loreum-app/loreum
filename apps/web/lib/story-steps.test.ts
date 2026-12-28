import { describe, expect, it } from "vitest";
import { hundredDays, hundredDaysConfig } from "./calendar-test-fixtures";
import { sliderSteps } from "./galaxy/time";
import {
  duringSliderTime,
  movedTo,
  nearestStop,
  nowOnSlider,
  steppedTime,
} from "./story-steps";

const config = hundredDaysConfig;
const months = sliderSteps({ start: 1180, end: 1200 }, hundredDays).small;
const days = sliderSteps({ start: 1182, end: 1183 }, hundredDays).small;

describe("a time slider in a world with months", () => {
  it("moves from month to month, though months have uneven lengths", () => {
    const next = (at: number) =>
      steppedTime(at, 1, { step: months, large: false }, config);
    expect(next(1182.3)).toBe(1182.6);
    expect(next(1182.61)).toBe(1183);
  });

  it("moves by a year from months, and by a month from days, in large steps", () => {
    expect(steppedTime(1182.3, 1, { step: months, large: true }, config)).toBe(
      1183,
    );
    expect(steppedTime(1182.05, 1, { step: days, large: true }, config)).toBe(
      1182.3,
    );
  });

  it("goes to the ends of the slider with Home and End, and to the next month with an arrow", () => {
    expect(movedTo(1180, 1190.3, "Home", months, config)).toBe(1180);
    expect(movedTo(1200, 1190.3, "End", months, config)).toBe(1200);
    expect(movedTo(1190.3 + months, 1190.3, "ArrowRight", months, config)).toBe(
      1190.6,
    );
  });

  it("stops a drag on the nearest first day", () => {
    expect(nearestStop(1182.27, months, config)).toBe(1182.3);
    expect(nearestStop(1182.05, months, config)).toBe(1182);
  });

  it("names the month or the day it is at", () => {
    expect(duringSliderTime(1182.61, months, config)).toBe(
      "in Frostfall 1182 AR",
    );
    expect(duringSliderTime(1182.74, days, config)).toBe(
      "on 14 Frostfall 1182 AR",
    );
  });

  it("counts everything in the month as now", () => {
    expect(nowOnSlider(1182, months, config)).toEqual({
      from: 1182,
      to: 1182.29,
    });
  });
});

describe("a time slider in a world without months", () => {
  it("leaves steps to the slider's numbers", () => {
    const plain = { ...config, timelineCalendar: null };
    expect(steppedTime(4, 1, { step: 0.5, large: false }, plain)).toBeNull();
    expect(nearestStop(4.27, 0.5, plain)).toBe(4.27);
    expect(nowOnSlider(4, 0.5, plain)).toEqual({ from: 3.75, to: 4.25 });
  });
});
