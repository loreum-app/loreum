import { describe, expect, it } from "vitest";
import { parseIsoDate, formatIsoDate } from "@/lib/timeline-dates";
import {
  arrivalAfter,
  journeyDates,
  journeyStart,
  lengthBetween,
  suggestedLength,
  travelersAt,
} from "./journey";
import { buildMapModel } from "./model";
import { chartValueAt } from "./time";
import { mapFixture } from "./test-fixtures";

const model = buildMapModel(mapFixture());

describe("journeyStart", () => {
  it("leaves from the place where every traveler is", () => {
    expect(journeyStart(model, ["luke", "obi-wan"], -19)).toEqual({
      fromPlaceId: "tatooine",
      problems: [],
    });
  });

  it("lets a traveler with no place yet join the others", () => {
    // Han first appears at 0 ABY.
    expect(journeyStart(model, ["luke", "han"], -10)).toEqual({
      fromPlaceId: "tatooine",
      problems: [],
    });
  });

  it("says who is where when the travelers are in different places", () => {
    // At 3 ABY Luke is on Dagobah; Han is still on Yavin 4.
    expect(journeyStart(model, ["luke", "han"], 3)).toEqual({
      fromPlaceId: null,
      problems: ["Luke is at Dagobah.", "Han is at Yavin 4."],
    });
  });

  it("stops a journey with a traveler who is dead by then", () => {
    expect(journeyStart(model, ["luke", "obi-wan"], 1)).toEqual({
      fromPlaceId: null,
      problems: ["Obi-Wan is dead by then."],
    });
  });
});

describe("travelersAt", () => {
  const everyone = ["han", "luke", "obi-wan"];

  it("offers travelers at the place then, and those with no place yet", () => {
    expect(travelersAt(model, everyone, "tatooine", -19)).toEqual({
      here: ["luke", "obi-wan"],
      unplaced: ["han"],
    });
  });

  it("leaves out travelers who are elsewhere or dead by then", () => {
    // At 3 ABY Luke is on Dagobah, Han on Yavin 4, and Obi-Wan is dead.
    expect(travelersAt(model, everyone, "dagobah", 3)).toEqual({
      here: ["luke"],
      unplaced: [],
    });
  });
});

describe("journey dates in a standard calendar", () => {
  const day = (iso: string) => parseIsoDate(iso)!;

  it("arrives a whole number of days later, across the end of a month", () => {
    expect(formatIsoDate(arrivalAfter(day("2040-01-30"), 3, "standard"))).toBe(
      "2040-02-02",
    );
  });

  it("counts the days between leaving and arriving", () => {
    expect(
      lengthBetween(day("2040-02-27"), day("2040-03-02"), "standard"),
    ).toBe(4);
  });

  it("leaves at the start of the day the slider is on", () => {
    // 2040.5 is half of the leap year 2040: 183 days after 1 January.
    expect(formatIsoDate(chartValueAt(2040.5, "standard"))).toBe("2040-07-02");
  });

  it("sends ISO dates", () => {
    const calendar = {
      ...mapFixture().calendar,
      timelineMode: "standard" as const,
    };
    expect(
      journeyDates(day("2040-01-30"), day("2040-02-02"), calendar),
    ).toEqual({ date: "2040-01-30", endDate: "2040-02-02" });
  });
});

describe("journey dates in a custom calendar", () => {
  it("adds the length in the calendar's own values", () => {
    expect(arrivalAfter(4.6, 0.1, "custom")).toBe(4.7);
  });

  it("sends the leaving date's label with both values", () => {
    expect(journeyDates(-19, -17, mapFixture().calendar)).toEqual({
      date: "19 BBY",
      dateValue: -19,
      endDateValue: -17,
    });
  });
});

describe("suggestedLength", () => {
  it("rounds up to whole days, at least one, in a standard calendar", () => {
    expect(suggestedLength(50, 20, "standard")).toBe(3);
    expect(suggestedLength(5, 20, "standard")).toBe(1);
  });

  it("keeps two decimal places in a custom calendar", () => {
    expect(suggestedLength(50, 3, "custom")).toBe(16.67);
  });

  it("suggests nothing without a pace", () => {
    expect(suggestedLength(50, 0, "standard")).toBeNull();
  });
});
