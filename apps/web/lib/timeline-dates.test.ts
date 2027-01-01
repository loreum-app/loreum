import { describe, expect, it } from "vitest";
import { hundredDaysConfig } from "./calendar-test-fixtures";
import type { TimelineEvent } from "@loreum/types";
import {
  formatEraBound,
  compareEventsChronologically,
  customDateLabel,
  eraYearToValue,
  formatEraRange,
  formatIsoDate,
  parseIsoDate,
  type CalendarLabelConfig,
  type TimelineConfig,
} from "./timeline-dates";

const standard: TimelineConfig = {
  timelineMode: "standard",
  timelineStart: null,
  timelineEnd: null,
  timelineLabelPrefix: null,
  timelineLabelSuffix: null,
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: null,
  timelineZeroSide: "after",
};

const custom: TimelineConfig = {
  timelineMode: "custom",
  timelineStart: 0,
  timelineEnd: 1200,
  timelineLabelPrefix: "Year ",
  timelineLabelSuffix: " AR",
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: null,
  timelineZeroSide: "after",
};

function event(id: string, fields: Partial<TimelineEvent> = {}): TimelineEvent {
  return {
    secret: false,
    id,
    projectId: "p",
    name: id,
    description: null,
    date: "",
    sortOrder: 0,
    periodStart: null,
    periodEnd: null,
    significance: "moderate",
    createdAt: "",
    entities: [],
    ...fields,
  };
}

describe("parseIsoDate", () => {
  it("reads an ISO date as local midnight, so it stays on the same calendar day", () => {
    expect(parseIsoDate("2071-03-05")).toBe(new Date(2071, 2, 5).getTime());
  });

  it("rejects text that is not an ISO date", () => {
    expect(parseIsoDate("4 ABY")).toBeNull();
  });

  it("rejects a day the month does not have", () => {
    expect(parseIsoDate("2071-02-29")).toBeNull();
  });
});

describe("formatIsoDate", () => {
  it("writes the local calendar day of an instant", () => {
    expect(formatIsoDate(new Date(2071, 2, 5, 23, 30).getTime())).toBe(
      "2071-03-05",
    );
  });

  it("keeps a two-digit year as written", () => {
    const date = new Date(0);
    date.setFullYear(44, 2, 15);
    date.setHours(0, 0, 0, 0);
    expect(formatIsoDate(date.getTime())).toBe("0044-03-15");
  });
});

describe("eraYearToValue", () => {
  it("places a whole year at local midnight on 1 January", () => {
    expect(eraYearToValue(2040)).toBe(new Date(2040, 0, 1).getTime());
  });
});

describe("compareEventsChronologically", () => {
  it("orders custom-calendar events by value, not by label text", () => {
    const events = [
      event("late", { date: "Year 1012 AR", dateValue: 1012 }),
      event("early", { date: "Year 20 AR", dateValue: 20 }),
      event("unplaced", { date: "Someday", dateValue: null }),
    ];
    expect(
      events.sort(compareEventsChronologically("custom")).map((e) => e.id),
    ).toEqual(["early", "late", "unplaced"]);
  });

  it("orders standard-calendar events by date and puts unreadable dates last", () => {
    const events = [
      event("unreadable", { date: "4 ABY" }),
      event("spring", { date: "2071-04-01" }),
      event("winter", { date: "2070-12-01" }),
    ];
    expect(
      events.sort(compareEventsChronologically("standard")).map((e) => e.id),
    ).toEqual(["winter", "spring", "unreadable"]);
  });

  it("places a span entered end first at its earlier date, as the gantt does", () => {
    const events = [
      event("armistice", { date: "1919-06-28" }),
      event("war years", { date: "1918-11-11", endDate: "1914-07-28" }),
      event("crisis", { date: "1915-01-01" }),
    ];

    expect(
      events.sort(compareEventsChronologically("standard")).map((e) => e.id),
    ).toEqual(["war years", "crisis", "armistice"]);
  });

  it("places a reversed custom-calendar span at its earlier value", () => {
    const events = [
      event("coronation", { dateValue: 20 }),
      event("long war", { dateValue: 30, endDateValue: 5 }),
    ];

    expect(
      events.sort(compareEventsChronologically("custom")).map((e) => e.id),
    ).toEqual(["long war", "coronation"]);
  });
});

describe("formatEraRange", () => {
  it("shows whole standard-calendar years as years", () => {
    expect(formatEraRange({ startDate: 2040, endDate: 2071 }, standard)).toBe(
      "2040 to 2071",
    );
  });

  it("shows a bound inside a year as a date", () => {
    // 2071 has 365 days; 31/365 of the way in is 1 February.
    expect(
      formatEraRange({ startDate: 2071 + 31 / 365, endDate: 2072 }, standard),
    ).toBe("Feb 1, 2071 to 2072");
  });

  it("shows custom-calendar bounds with the project's labels", () => {
    expect(formatEraRange({ startDate: 420, endDate: 610 }, custom)).toBe(
      "Year 420 AR to Year 610 AR",
    );
  });
});

describe("customDateLabel", () => {
  const starWars: CalendarLabelConfig = {
    timelineLabelPrefix: null,
    timelineLabelSuffix: " ABY",
    timelineBeforeZeroPrefix: null,
    timelineBeforeZeroSuffix: " BBY",
    timelineZeroSide: "after",
  };

  it("keeps the minus sign and the regular labels when no before-zero labels are set", () => {
    expect([-19, 0, 402].map((v) => customDateLabel(v, custom))).toEqual([
      "Year -19 AR",
      "Year 0 AR",
      "Year 402 AR",
    ]);
  });

  it("writes values below zero by their absolute value with the before-zero labels", () => {
    expect(
      [-19, -0.5, -0.04, 0, 4].map((v) => customDateLabel(v, starWars)),
    ).toEqual(["19 BBY", "0.5 BBY", "0 BBY", "0 ABY", "4 ABY"]);
  });

  it("labels the offsets from zero as year 0 on their own side", () => {
    expect([-0.01, 0, 0.01].map((v) => customDateLabel(v, starWars))).toEqual([
      "0 BBY",
      "0 ABY",
      "0 ABY",
    ]);
    const zeroBefore = { ...starWars, timelineZeroSide: "before" as const };
    expect([-0.01, 0, 0.01].map((v) => customDateLabel(v, zeroBefore))).toEqual(
      ["0 BBY", "0 BBY", "0 ABY"],
    );
  });

  it("writes year 0 with the before-zero labels when zero is on the before side", () => {
    const zeroBefore = { ...starWars, timelineZeroSide: "before" as const };
    expect(
      [-19, -0.5, -0.04, 0, 0.04, 0.5, 4].map((v) =>
        customDateLabel(v, zeroBefore),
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
      [-19, 0, 402].map((v) =>
        customDateLabel(v, { ...custom, timelineZeroSide: "before" }),
      ),
    ).toEqual(["Year -19 AR", "Year 0 AR", "Year 402 AR"]);
  });

  it("writes a fractional value to one decimal place", () => {
    expect(
      [402.5, 402.25, 402.04].map((v) => customDateLabel(v, custom)),
    ).toEqual(["Year 402.5 AR", "Year 402.3 AR", "Year 402 AR"]);
  });
});

describe("formatEraBound", () => {
  it.each([
    { bound: 1182.3, written: null, label: "1 Highsun 1182 AR" },
    { bound: 1182.3, written: "1182/m2", label: "Highsun 1182 AR" },
    { bound: 1182, written: null, label: "1182 AR" },
  ])(
    "shows $bound written as $written as $label in a calendar with its own months",
    ({ bound, written, label }) => {
      expect(formatEraBound(bound, hundredDaysConfig, written)).toBe(label);
    },
  );
});
