import { describe, expect, it } from "vitest";
import type { Era, TimelineEvent } from "@loreum/types";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { buildRange, eventDatePatch } from "./gantt-adapter";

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

function event(fields: Partial<TimelineEvent>): TimelineEvent {
  return {
    id: "e1",
    projectId: "p",
    name: "The Breach",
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

function era(startDate: number, endDate: number): Era {
  return {
    id: "era",
    name: "Era",
    slug: "era",
    description: null,
    color: null,
    startDate,
    endDate,
    sortOrder: 0,
  };
}

const local = (y: number, m: number, d: number) =>
  new Date(y, m - 1, d).getTime();

describe("eventDatePatch", () => {
  it("moves a standard-calendar span by writing both local dates", () => {
    const span = event({ date: "2071-03-05", endDate: "2071-03-09" });
    expect(
      eventDatePatch(
        span,
        { start: local(2071, 4, 1), end: local(2071, 4, 5) },
        standard,
      ),
    ).toEqual({ date: "2071-04-01", endDate: "2071-04-05" });
  });

  it("keeps a single-point event a point when it is moved", () => {
    const point = event({ date: "2071-03-05" });
    expect(
      eventDatePatch(
        point,
        { start: local(2071, 6, 1), end: local(2071, 7, 1) },
        standard,
      ),
    ).toEqual({ date: "2071-06-01" });
  });

  it("turns a point into a span ending at its old date when its start edge is dragged", () => {
    const point = event({ date: "2071-03-05" });
    expect(
      eventDatePatch(point, { start: local(2071, 1, 1) }, standard),
    ).toEqual({ date: "2071-01-01", endDate: "2071-03-05" });
  });

  it("changes only the end when the end edge is dragged", () => {
    const point = event({ date: "2071-03-05" });
    expect(eventDatePatch(point, { end: local(2071, 5, 1) }, standard)).toEqual(
      { endDate: "2071-05-01" },
    );
  });

  it("rounds custom values to whole numbers and rewrites their labels", () => {
    const span = event({
      date: "Year 402 AR",
      dateValue: 402,
      endDate: "Year 468 AR",
      endDateValue: 468,
    });
    expect(eventDatePatch(span, { start: 409.2, end: 475.6 }, custom)).toEqual({
      date: "Year 409 AR",
      dateValue: 409,
      endDate: "Year 476 AR",
      endDateValue: 476,
    });
  });
});

describe("buildRange", () => {
  it("uses the configured values in custom mode", () => {
    expect(buildRange(custom, [], [])).toEqual({
      mode: "custom",
      min: 0,
      max: 1200,
      prefix: "Year ",
      suffix: " AR",
    });
  });

  it("covers eras as well as events in standard mode", () => {
    const range = buildRange(
      { ...standard, timelineStart: 2040, timelineEnd: 2071 },
      [event({ date: "2050-06-01" })],
      [era(2030, 2045)],
    );
    // Configured years run through the end of the latest one.
    expect(range).toEqual({
      mode: "standard",
      min: local(2030, 1, 1),
      max: local(2072, 1, 1),
    });
  });
});
