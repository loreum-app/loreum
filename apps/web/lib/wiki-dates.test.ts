import { describe, expect, it } from "vitest";
import type { WikiOverview } from "@loreum/types";
import { hundredDays } from "./calendar-test-fixtures";
import { wikiDateLabel, wikiEraRange } from "./wiki-dates";

const custom: WikiOverview["calendar"] = {
  mode: "custom",
  prefix: null,
  suffix: " ABY",
  beforeZeroPrefix: null,
  beforeZeroSuffix: " BBY",
  zeroSide: "after",
  start: null,
  end: null,
  timelineCalendar: null,
};

describe("wikiDateLabel", () => {
  it("labels a custom-calendar date from its value with the world's current labels", () => {
    expect(wikiDateLabel(custom, "Year -19", -19, null)).toBe("19 BBY");
  });

  it("shows a standard-calendar date as stored", () => {
    expect(
      wikiDateLabel({ ...custom, mode: "standard" }, "0010-01-01", null, null),
    ).toBe("0010-01-01");
  });

  it("shows a date known to the month as a month", () => {
    expect(
      wikiDateLabel(
        { ...custom, suffix: " AR", timelineCalendar: hundredDays },
        "Frostfall 1182 AR",
        1182.61,
        "1182/m4",
      ),
    ).toBe("Frostfall 1182 AR");
    expect(
      wikiDateLabel(
        { ...custom, mode: "standard" },
        "2040-03-01",
        null,
        "2040-03",
      ),
    ).toBe("2040-03");
  });
});

describe("wikiEraRange", () => {
  it("names an era's bounds as written, and leaves out an end after the cutoff", () => {
    const calendar = { ...custom, suffix: null, timelineCalendar: hundredDays };
    const era = {
      startDate: 1182.3,
      startWritten: "1182/m2",
      endDate: 1190,
      endWritten: "1190",
    };
    expect(wikiEraRange(calendar, era)).toBe("Highsun 1182 to 1190");
    expect(
      wikiEraRange(calendar, { ...era, endDate: null, endWritten: null }),
    ).toBe("From Highsun 1182");
  });
});
