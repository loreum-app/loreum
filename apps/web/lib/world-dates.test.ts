import { describe, expect, it } from "vitest";
import {
  hundredDaysChart as calendar,
  hundredDaysConfig,
} from "./calendar-test-fixtures";
import { chartCalendar } from "./timeline-chart/calendar";
import { formatIsoDate } from "./timeline-dates";
import {
  dateAt,
  dateLabel,
  dateReading,
  dateText,
  lastPosition,
  nextUnitStart,
  readDateText,
  shiftedDate,
} from "./world-dates";

const standard = chartCalendar({
  ...hundredDaysConfig,
  timelineMode: "standard",
  timelineCalendar: null,
});

describe("reading a typed date", () => {
  it("reads a day, a month, a season, or a year as exactly as it is typed", () => {
    expect(
      ["14 Frostfall 1182", "Frostfall 1182", "Winter 1182", "1182"].map(
        (text) => readDateText(text, calendar),
      ),
    ).toEqual([
      { value: 1182.74, written: "1182/m4/14" },
      { value: 1182.61, written: "1182/m4" },
      { value: 1182.61, written: "1182/s6" },
      { value: 1182, written: "1182" },
    ]);
  });

  it("refuses a day that the month doesn't have", () => {
    expect(readDateText("31 Thaw 1182", calendar)).toBeNull();
  });

  it("takes year 0", () => {
    expect(readDateText("2 Thaw 0", calendar)).toEqual({
      value: 0.01,
      written: "0/m1/2",
    });
  });

  it("reads back the text that its field shows", () => {
    for (const written of ["1182/m4/14", "1182/m4", "1182/s6", "1182"]) {
      const date = {
        value:
          written === "1182"
            ? 1182
            : written === "1182/m4/14"
              ? 1182.74
              : 1182.61,
        written,
      };
      expect(readDateText(dateText(date, calendar), calendar)).toEqual(date);
    }
  });

  it("reads a month in a standard calendar, and a full date without marking it", () => {
    const march = readDateText("March 2040", standard)!;
    expect([formatIsoDate(march.value), march.written]).toEqual([
      "2040-03-01",
      "2040-03",
    ]);
    const day = readDateText("2040-3-5", standard)!;
    expect([formatIsoDate(day.value), day.written]).toEqual([
      "2040-03-05",
      null,
    ]);
  });
});

describe("showing a date", () => {
  it("names a plain number as the year it always was", () => {
    expect(dateLabel({ value: 1182, written: null }, calendar)).toBe("1182 AR");
  });

  it("adds the weekday and the moon to an exact day", () => {
    // Frostfall starts on a Plowday, and Selda was full on 1 Thaw 1182, 60
    // days before 1 Highsun plus 30 days.
    expect(dateReading({ value: 1182.3, written: "1182/m2/1" }, calendar)).toBe(
      "1 Highsun 1182 AR · Plowday · Selda: full moon",
    );
  });
});

describe("the days a date can mean", () => {
  it("reach to the last day of its month, season, or year", () => {
    expect(
      ["1182/m1", "1182/s5", "1182"].map((written) =>
        lastPosition({ value: 1182, written }, calendar),
      ),
    ).toEqual([1182.29, 1182.6, 1182.99]);
  });
});

describe("moving a date", () => {
  it("keeps a month a month", () => {
    expect(
      shiftedDate({ value: 1182.61, written: "1182/m4" }, 1, "month", calendar),
    ).toEqual({ value: 1183, written: "1183/m1" });
  });

  it("doesn't move a year by days", () => {
    expect(
      shiftedDate({ value: 1182, written: "1182" }, 3, "day", calendar),
    ).toBeNull();
  });
});

describe("stepping through the calendar", () => {
  it("goes to the next month's first day, and back to this one's", () => {
    expect(nextUnitStart(1182.31, 1, "month", calendar)).toBe(1182.6);
    expect(nextUnitStart(1182.31, -1, "month", calendar)).toBe(1182.3);
    expect(nextUnitStart(1182.3, -1, "month", calendar)).toBe(1182);
  });

  it("names the unit that a position is in", () => {
    expect(dateAt(1182.75, "month", calendar).written).toBe("1182/m4");
    expect(dateAt(1182.6, "month", calendar).written).toBe("1182/x3/1");
  });
});
