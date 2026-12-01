import { describe, expect, it } from "vitest";
import type { TimelineEvent } from "@loreum/types";
import {
  compareEventsChronologically,
  eraYearToValue,
  formatEraRange,
  formatIsoDate,
  parseIsoDate,
  type TimelineConfig,
} from "./timeline-dates";

const standard: TimelineConfig = {
  timelineMode: "standard",
  timelineStart: null,
  timelineEnd: null,
  timelineLabelPrefix: null,
  timelineLabelSuffix: null,
};

const custom: TimelineConfig = {
  timelineMode: "custom",
  timelineStart: 0,
  timelineEnd: 1200,
  timelineLabelPrefix: "Year ",
  timelineLabelSuffix: " AR",
};

function event(id: string, fields: Partial<TimelineEvent> = {}): TimelineEvent {
  return {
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
