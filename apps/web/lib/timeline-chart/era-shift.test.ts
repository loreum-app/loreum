import { describe, expect, it } from "vitest";
import { hundredDaysChart } from "@/lib/calendar-test-fixtures";
import { chartCalendar } from "./calendar";
import {
  eraShiftFor,
  eraShiftLabel,
  eraShiftRequest,
  shiftedEraBounds,
  shiftedEventDates,
  type ShiftedEventDates,
} from "./era-shift";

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

const DAY_MS = 86_400_000;
const YEAR_MS = 365.2425 * DAY_MS;
const MONTH_MS = YEAR_MS / 12;

describe("the shift a drag makes", () => {
  it("rounds a custom drag to whole values and sends them as values", () => {
    const shift = eraShiftFor(2.6, "whole");
    expect(shift).toEqual({ amount: 3, unit: "whole" });
    expect(eraShiftRequest(shift)).toEqual({ amount: 3, unit: "value" });
  });

  it("rounds a custom drag to tenths for finer steps", () => {
    const shift = eraShiftFor(-0.44, "tenth");
    expect(shift).toEqual({ amount: -0.4, unit: "tenth" });
    expect(eraShiftRequest(shift)).toEqual({ amount: -0.4, unit: "value" });
  });

  it("counts a standard drag in whole calendar units", () => {
    expect(eraShiftRequest(eraShiftFor(YEAR_MS * 2.3, "year"))).toEqual({
      amount: 2,
      unit: "year",
    });
    expect(eraShiftRequest(eraShiftFor(-MONTH_MS * 1.6, "month"))).toEqual({
      amount: -2,
      unit: "month",
    });
    expect(eraShiftRequest(eraShiftFor(DAY_MS * 9.8, "day"))).toEqual({
      amount: 10,
      unit: "day",
    });
  });

  it("reads a drag back to the start as no move, never as minus zero", () => {
    const shift = eraShiftFor(-0.3, "whole");
    expect(Object.is(shift.amount, 0)).toBe(true);
    expect(eraShiftLabel(shift)).toBe("No change");
  });
});

describe("an era's bounds after a shift", () => {
  it("adds the amount in a custom calendar", () => {
    expect(
      shiftedEraBounds(
        { startDate: -22, endDate: -19 },
        { amount: 2, unit: "whole" },
        starWars,
      ),
    ).toEqual({
      startDate: -20,
      endDate: -17,
      startWritten: null,
      endWritten: null,
    });
  });

  it("gives clean custom bounds after a move by a tenth", () => {
    expect(
      shiftedEraBounds(
        { startDate: 4.6, endDate: 5.6 },
        { amount: 0.1, unit: "tenth" },
        starWars,
      ),
    ).toEqual({
      startDate: 4.7,
      endDate: 5.7,
      startWritten: null,
      endWritten: null,
    });
  });

  it("keeps whole standard years whole", () => {
    expect(
      shiftedEraBounds(
        { startDate: 2040, endDate: 2071 },
        { amount: 3, unit: "year" },
        standard,
      ),
    ).toEqual({
      startDate: 2043,
      endDate: 2074,
      startWritten: null,
      endWritten: null,
    });
  });

  it("moves standard bounds by calendar months, so the start of a year becomes the start of February", () => {
    // 1 February is 31 days into 2040 (366 days) and into 2041 (365 days).
    const moved = shiftedEraBounds(
      { startDate: 2040, endDate: 2041 },
      { amount: 1, unit: "month" },
      standard,
    );
    expect(moved.startDate).toBeCloseTo(2040 + 31 / 366, 9);
    expect(moved.endDate).toBeCloseTo(2041 + 31 / 365, 9);
  });

  it("moves the written months of an invented calendar", () => {
    expect(
      shiftedEraBounds(
        {
          startDate: 1182.3,
          startWritten: "1182/m2",
          endDate: 1183,
          endWritten: "1183",
        },
        { amount: 1, unit: "year" },
        hundredDaysChart,
      ),
    ).toEqual({
      startDate: 1183.3,
      startWritten: "1183/m2",
      endDate: 1184,
      endWritten: "1184",
    });
  });
});

describe("an event's dates after its era moves", () => {
  it("moves a custom span and rewrites both labels across zero", () => {
    expect(
      shiftedEventDates(
        {
          date: "2 BBY",
          endDate: "1 ABY",
          dateValue: -2,
          endDateValue: 1,
        },
        { amount: 3, unit: "whole" },
        starWars,
      ),
    ).toEqual({
      date: "1 ABY",
      dateValue: 1,
      endDate: "4 ABY",
      endDateValue: 4,
      dateWritten: null,
      endDateWritten: null,
    });
  });

  it("gives a custom event without an end label no end label", () => {
    expect(
      shiftedEventDates(
        { date: "19 BBY", endDate: null, dateValue: -19, endDateValue: null },
        { amount: -0.5, unit: "tenth" },
        starWars,
      ),
    ).toEqual({
      date: "19.5 BBY",
      dateValue: -19.5,
      endDate: null,
      endDateValue: null,
      dateWritten: null,
      endDateWritten: null,
    });
  });

  it("gives clean values after three moves by a tenth, as the API stores them", () => {
    const tenth = { amount: 0.1, unit: "tenth" } as const;
    let dates: ShiftedEventDates = {
      date: "4.6 ABY",
      endDate: "5.1 ABY",
      dateValue: 4.6,
      endDateValue: 5.1,
    };
    for (let i = 0; i < 3; i++) {
      dates = shiftedEventDates(dates, tenth, starWars)!;
    }
    expect(dates).toEqual({
      date: "4.9 ABY",
      dateValue: 4.9,
      endDate: "5.4 ABY",
      endDateValue: 5.4,
      dateWritten: null,
      endDateWritten: null,
    });
  });

  it("leaves a custom event without a value where it is", () => {
    expect(
      shiftedEventDates(
        {
          date: "Long ago",
          endDate: null,
          dateValue: null,
          endDateValue: null,
        },
        { amount: 2, unit: "whole" },
        starWars,
      ),
    ).toBeNull();
  });

  it("clamps a standard date to the end of a shorter month", () => {
    expect(
      shiftedEventDates(
        {
          date: "2040-01-31",
          endDate: "2040-03-31",
          dateValue: null,
          endDateValue: null,
        },
        { amount: 1, unit: "month" },
        standard,
      ),
    ).toEqual({
      date: "2040-02-29",
      endDate: "2040-04-30",
      dateValue: null,
      endDateValue: null,
      dateWritten: null,
      endDateWritten: null,
    });
  });

  it("moves 29 February to 28 February a year later and keeps a time after the date", () => {
    expect(
      shiftedEventDates(
        {
          date: "2040-02-29T10:00",
          endDate: null,
          dateValue: null,
          endDateValue: null,
        },
        { amount: 1, unit: "year" },
        standard,
      ),
    ).toEqual({
      date: "2041-02-28T10:00",
      endDate: null,
      dateValue: null,
      endDateValue: null,
      dateWritten: null,
      endDateWritten: null,
    });
  });

  it("keeps a standard end date that is not an ISO date", () => {
    expect(
      shiftedEventDates(
        {
          date: "2040-05-01",
          endDate: "later that year",
          dateValue: null,
          endDateValue: null,
        },
        { amount: -10, unit: "day" },
        standard,
      ),
    ).toEqual({
      date: "2040-04-21",
      endDate: "later that year",
      dateValue: null,
      endDateValue: null,
      dateWritten: null,
      endDateWritten: null,
    });
  });

  it("leaves a standard event without an ISO date where it is", () => {
    expect(
      shiftedEventDates(
        {
          date: "the long winter",
          endDate: null,
          dateValue: null,
          endDateValue: null,
        },
        { amount: 1, unit: "year" },
        standard,
      ),
    ).toBeNull();
  });
});

describe("the shift label", () => {
  it("signs the amount and names the unit", () => {
    expect(eraShiftLabel({ amount: 2, unit: "year" })).toBe("+2 years");
    expect(eraShiftLabel({ amount: -1, unit: "month" })).toBe("-1 month");
    expect(eraShiftLabel({ amount: 10, unit: "day" })).toBe("+10 days");
  });

  it("counts custom values as years, including tenths", () => {
    expect(eraShiftLabel({ amount: 3, unit: "whole" })).toBe("+3 years");
    expect(eraShiftLabel({ amount: 0.5, unit: "tenth" })).toBe("+0.5 years");
    expect(eraShiftLabel({ amount: -1, unit: "whole" })).toBe("-1 year");
  });
});
