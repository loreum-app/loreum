import { describe, expect, it } from "vitest";
import {
  type CalendarLabels,
  customDateLabel,
  EventDates,
  eraYearToMs,
  expandEraToContain,
  msToEraYear,
  parseIsoDate,
  roundCustomValue,
  shiftEraYear,
  shiftIsoDate,
  YEAR_ZERO_OFFSET,
} from "./era-calendar";

const standard = { mode: "standard", months: null } as const;
const custom = { mode: "custom", months: null } as const;

function standardEvent(
  date: string,
  endDate: string | null = null,
): EventDates {
  return {
    date,
    endDate,
    dateValue: null,
    endDateValue: null,
    dateWritten: null,
    endDateWritten: null,
  };
}

function customEvent(
  dateValue: number | null,
  endDateValue: number | null = null,
): EventDates {
  return {
    date: "label",
    endDate: null,
    dateValue,
    endDateValue,
    dateWritten: null,
    endDateWritten: null,
  };
}

describe("parseIsoDate", () => {
  it("reads an ISO date as UTC midnight of that day", () => {
    expect(parseIsoDate("2071-03-05")).toBe(Date.UTC(2071, 2, 5));
  });

  it("ignores a time after the date", () => {
    expect(parseIsoDate("2071-03-05T14:30:00Z")).toBe(Date.UTC(2071, 2, 5));
  });

  it("rejects text that is not an ISO date", () => {
    expect(parseIsoDate("4 ABY")).toBeNull();
    expect(parseIsoDate("March 5, 2071")).toBeNull();
  });

  it("rejects a day the month does not have", () => {
    expect(parseIsoDate("2071-02-30")).toBeNull();
  });
});

describe("era years", () => {
  it("places a whole year at the start of 1 January", () => {
    expect(eraYearToMs(2040)).toBe(Date.UTC(2040, 0, 1));
  });

  it("places a half year halfway through that year", () => {
    // 2041 has 365 days, so its midpoint is noon on 2 July.
    expect(eraYearToMs(2041.5)).toBe(Date.UTC(2041, 6, 2, 12));
  });

  it("reads an instant back as the year it falls in plus the elapsed fraction", () => {
    expect(msToEraYear(Date.UTC(2041, 6, 2, 12))).toBeCloseTo(2041.5, 10);
  });
});

describe("shiftIsoDate", () => {
  it("moves a date by whole years", () => {
    expect(shiftIsoDate("2071-03-05", 3, "year")).toBe("2074-03-05");
  });

  it("moves a date backwards across a year boundary by months", () => {
    expect(shiftIsoDate("2071-02-10", -3, "month")).toBe("2070-11-10");
  });

  it("clamps to the last day of a shorter month", () => {
    expect(shiftIsoDate("2071-01-31", 1, "month")).toBe("2071-02-28");
    expect(shiftIsoDate("2072-02-29", 1, "year")).toBe("2073-02-28");
  });

  it("moves a date by days", () => {
    expect(shiftIsoDate("2071-12-30", 7, "day")).toBe("2072-01-06");
  });

  it("keeps a time after the date", () => {
    expect(shiftIsoDate("2071-03-05T09:00", 1, "day")).toBe("2071-03-06T09:00");
  });

  it("returns null for a date it cannot read", () => {
    expect(shiftIsoDate("Spring 2071", 1, "year")).toBeNull();
  });
});

describe("shiftEraYear", () => {
  it("adds whole years exactly", () => {
    expect(shiftEraYear(2040, 3, "year")).toBe(2043);
  });

  it("moves the start of a year by months to the first of the later month", () => {
    expect(eraYearToMs(shiftEraYear(2040, 3, "month"))).toBeCloseTo(
      Date.UTC(2040, 3, 1),
      -1,
    );
  });
});

describe("expandEraToContain", () => {
  const era = { startDate: 2040, endDate: 2071 };

  it("leaves an era alone when the event is inside it", () => {
    expect(
      expandEraToContain(era, standardEvent("2050-06-01"), standard),
    ).toBeNull();
  });

  it("treats an era's end year as the start of that year", () => {
    expect(
      expandEraToContain(era, standardEvent("2071-01-01"), standard),
    ).toBeNull();
  });

  it("extends the end to the next whole year when an event ends after the era", () => {
    expect(
      expandEraToContain(
        era,
        standardEvent("2069-01-01", "2071-03-05"),
        standard,
      ),
    ).toEqual({ startDate: 2040, endDate: 2072 });
  });

  it("extends the start back to the event's year when an event starts before the era", () => {
    expect(
      expandEraToContain(era, standardEvent("2038-09-14"), standard),
    ).toEqual({ startDate: 2038, endDate: 2071 });
  });

  it("extends both ends when an event spans the whole era and more", () => {
    expect(
      expandEraToContain(
        era,
        standardEvent("2039-05-01", "2072-05-01"),
        standard,
      ),
    ).toEqual({ startDate: 2039, endDate: 2073 });
  });

  it("leaves an era alone when a standard-mode event has no ISO date", () => {
    expect(
      expandEraToContain(era, standardEvent("4 ABY"), standard),
    ).toBeNull();
  });

  it("extends a custom-mode era exactly to the event's values", () => {
    expect(
      expandEraToContain(
        { startDate: 420, endDate: 610 },
        customEvent(590, 655.5),
        custom,
      ),
    ).toEqual({ startDate: 420, endDate: 655.5 });
  });

  it("contains a single-point custom event at its start value", () => {
    expect(
      expandEraToContain(
        { startDate: 420, endDate: 610 },
        customEvent(610),
        custom,
      ),
    ).toBeNull();
    expect(
      expandEraToContain(
        { startDate: 420, endDate: 610 },
        customEvent(400),
        custom,
      ),
    ).toEqual({ startDate: 400, endDate: 610 });
  });

  it("leaves an era alone when a custom-mode event has no value", () => {
    expect(
      expandEraToContain(
        { startDate: 0, endDate: 10 },
        customEvent(null),
        custom,
      ),
    ).toBeNull();
  });
});

describe("roundCustomValue", () => {
  it("removes floating-point noise from a sum of tenths", () => {
    expect(roundCustomValue(4.6 + 0.1)).toBe(4.7);
    expect(roundCustomValue(-19 + 2.8)).toBe(-16.2);
  });

  it("keeps a value written with six decimal places", () => {
    expect(roundCustomValue(4.123456)).toBe(4.123456);
  });

  it("keeps large values and never returns minus zero", () => {
    expect(roundCustomValue(35_000_000_000.5)).toBe(35_000_000_000.5);
    expect(Object.is(roundCustomValue(-0.0000001), 0)).toBe(true);
  });
});

describe("customDateLabel", () => {
  const labels: CalendarLabels = {
    prefix: "Year ",
    suffix: " AR",
    beforeZeroPrefix: null,
    beforeZeroSuffix: null,
    zeroSide: "after",
  };

  it("keeps the minus sign and the regular labels when no before-zero labels are set", () => {
    expect([-19, 0, 4].map((v) => customDateLabel(v, labels))).toEqual([
      "Year -19 AR",
      "Year 0 AR",
      "Year 4 AR",
    ]);
  });

  it("writes values below zero by their absolute value with the before-zero labels", () => {
    const starWars: CalendarLabels = {
      prefix: null,
      suffix: " ABY",
      beforeZeroPrefix: null,
      beforeZeroSuffix: " BBY",
      zeroSide: "after",
    };
    expect(
      [-19, -0.5, -0.04, 0, 4].map((v) => customDateLabel(v, starWars)),
    ).toEqual(["19 BBY", "0.5 BBY", "0 BBY", "0 ABY", "4 ABY"]);
  });

  it("labels the offsets from zero as year 0 on their own side", () => {
    const starWars: CalendarLabels = {
      prefix: null,
      suffix: " ABY",
      beforeZeroPrefix: null,
      beforeZeroSuffix: " BBY",
      zeroSide: "after",
    };
    expect(
      [-YEAR_ZERO_OFFSET, 0, YEAR_ZERO_OFFSET].map((v) =>
        customDateLabel(v, starWars),
      ),
    ).toEqual(["0 BBY", "0 ABY", "0 ABY"]);
    expect(
      [-YEAR_ZERO_OFFSET, 0, YEAR_ZERO_OFFSET].map((v) =>
        customDateLabel(v, { ...starWars, zeroSide: "before" }),
      ),
    ).toEqual(["0 BBY", "0 BBY", "0 ABY"]);
  });

  it("writes year 0 with the before-zero labels when zero is on the before side", () => {
    const starWars: CalendarLabels = {
      prefix: null,
      suffix: " ABY",
      beforeZeroPrefix: null,
      beforeZeroSuffix: " BBY",
      zeroSide: "before",
    };
    expect(
      [-19, -0.5, -0.04, 0, 0.04, 0.5, 4].map((v) =>
        customDateLabel(v, starWars),
      ),
    ).toEqual([
      "19 BBY",
      "0.5 BBY",
      "0 BBY",
      "0 BBY",
      "0 ABY",
      "0.5 ABY",
      "4 ABY",
    ]);
  });

  it("writes year 0 with the regular labels on the before side when no before-zero labels are set", () => {
    expect(
      [-19, 0, 4].map((v) =>
        customDateLabel(v, { ...labels, zeroSide: "before" }),
      ),
    ).toEqual(["Year -19 AR", "Year 0 AR", "Year 4 AR"]);
  });

  it("writes a fractional value to one decimal place", () => {
    expect(
      [402.5, 402.25, 402.04].map((v) => customDateLabel(v, labels)),
    ).toEqual(["Year 402.5 AR", "Year 402.3 AR", "Year 402 AR"]);
  });
});
