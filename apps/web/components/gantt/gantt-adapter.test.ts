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
  const months = (amount: number) => ({ amount, unit: "month" as const });

  it("moves a span by whole months and keeps the day of the month", () => {
    const span = event({ date: "2071-03-15", endDate: "2071-04-20" });
    expect(
      eventDatePatch(span, { mode: "move", shift: months(2) }, standard),
    ).toEqual({ date: "2071-05-15", endDate: "2071-06-20" });
  });

  it("clamps a moved date to the end of a shorter month", () => {
    const point = event({ date: "2071-01-31" });
    expect(
      eventDatePatch(point, { mode: "move", shift: months(1) }, standard),
    ).toEqual({ date: "2071-02-28" });
  });

  it("keeps a single-point event a point when it is moved", () => {
    const point = event({ date: "2071-03-05" });
    expect(
      eventDatePatch(
        point,
        { mode: "move", shift: { amount: -1, unit: "year" } },
        standard,
      ),
    ).toEqual({ date: "2070-03-05" });
  });

  it("turns a point into a span ending at its old date when its start edge is dragged", () => {
    const point = event({ date: "2071-03-05" });
    expect(
      eventDatePatch(
        point,
        { mode: "resize-start", shift: months(-2) },
        standard,
      ),
    ).toEqual({ date: "2071-01-05", endDate: "2071-03-05" });
  });

  it("changes only the end when the end edge is dragged", () => {
    const span = event({ date: "2071-03-05", endDate: "2071-03-20" });
    expect(
      eventDatePatch(
        span,
        { mode: "resize-end", shift: { amount: 7, unit: "day" } },
        standard,
      ),
    ).toEqual({ endDate: "2071-03-27" });
  });

  it("stops a dragged start edge at the event's end", () => {
    const span = event({ date: "2071-03-05", endDate: "2071-03-20" });
    expect(
      eventDatePatch(
        span,
        { mode: "resize-start", shift: months(1) },
        standard,
      ),
    ).toEqual({ date: "2071-03-20" });
  });

  it("moves custom values by the shift and rewrites their labels", () => {
    const span = event({
      date: "Year 402 AR",
      dateValue: 402,
      endDate: "Year 468 AR",
      endDateValue: 468,
    });
    expect(
      eventDatePatch(
        span,
        { mode: "move", shift: { amount: 26, unit: "value" } },
        custom,
      ),
    ).toEqual({
      date: "Year 428 AR",
      dateValue: 428,
      endDate: "Year 494 AR",
      endDateValue: 494,
    });
  });

  it("gives a custom point a labelled end when its end edge is dragged", () => {
    const point = event({ date: "Year 20 AR", dateValue: 20 });
    expect(
      eventDatePatch(
        point,
        { mode: "resize-end", shift: { amount: 40, unit: "value" } },
        custom,
      ),
    ).toEqual({ endDate: "Year 60 AR", endDateValue: 60 });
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
