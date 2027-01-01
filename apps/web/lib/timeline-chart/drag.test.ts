import { describe, expect, it } from "vitest";
import {
  chartCalendar,
  placementPatch,
  type Placement,
  type SnapUnit,
} from "./calendar";
import { dragPlacement, type DragHandle } from "./drag";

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

const MONTH_MS = (365.2425 * 86_400_000) / 12;

function day(year: number, month: number, date: number): number {
  return new Date(year, month - 1, date).getTime();
}

/** A drag's result as the API update the chart sends on release. */
function savedAfterDrag(
  placement: Placement,
  handle: DragHandle,
  distance: number,
  unit: SnapUnit,
): ReturnType<typeof placementPatch> {
  const calendar = unit === "whole" || unit === "tenth" ? starWars : standard;
  return placementPatch(
    dragPlacement(placement, handle, distance, unit, calendar),
    calendar,
  );
}

describe("dragging an event", () => {
  it("moves a custom point by whole years and saves its new value and label", () => {
    expect(
      savedAfterDrag({ start: -19, end: null }, "move", 3.4, "whole"),
    ).toEqual({
      date: "16 BBY",
      dateValue: -16,
      endDate: null,
      endDateValue: null,
    });
  });

  it("moves a custom span across zero and keeps its length", () => {
    expect(savedAfterDrag({ start: -3, end: 1 }, "move", 4, "whole")).toEqual({
      date: "1 ABY",
      dateValue: 1,
      endDate: "5 ABY",
      endDateValue: 5,
    });
  });

  it("moves a fractional custom date by whole years without floating-point noise", () => {
    expect(
      savedAfterDrag({ start: 0.57, end: null }, "move", 1.2, "whole"),
    ).toEqual({
      date: "1.6 ABY",
      dateValue: 1.57,
      endDate: null,
      endDateValue: null,
    });
  });

  it("moves in tenths for finer steps", () => {
    expect(
      savedAfterDrag({ start: 4, end: null }, "move", 0.44, "tenth"),
    ).toEqual({
      date: "4.4 ABY",
      dateValue: 4.4,
      endDate: null,
      endDateValue: null,
    });
  });

  it("moves a standard span by whole months and keeps both days of the month", () => {
    expect(
      savedAfterDrag(
        { start: day(2040, 1, 31), end: day(2040, 3, 15) },
        "move",
        MONTH_MS,
        "month",
      ),
    ).toEqual({ date: "2040-02-29", endDate: "2040-04-15" });
  });
});

describe("resizing an event", () => {
  it("drags a span's start earlier and saves the new start only", () => {
    expect(
      savedAfterDrag({ start: -22, end: -19 }, "start", -2, "whole"),
    ).toEqual({
      date: "24 BBY",
      dateValue: -24,
      endDate: "19 BBY",
      endDateValue: -19,
    });
  });

  it("drags a span's end later", () => {
    expect(savedAfterDrag({ start: -22, end: -19 }, "end", 5, "whole")).toEqual(
      {
        date: "22 BBY",
        dateValue: -22,
        endDate: "14 BBY",
        endDateValue: -14,
      },
    );
  });

  it("makes a point into a span when its end handle is dragged right", () => {
    expect(savedAfterDrag({ start: 0, end: null }, "end", 4, "whole")).toEqual({
      date: "0 ABY",
      dateValue: 0,
      endDate: "4 ABY",
      endDateValue: 4,
    });
  });

  it("makes a span into a point when its end is dragged onto its start", () => {
    expect(
      savedAfterDrag({ start: -22, end: -19 }, "end", -3, "whole"),
    ).toEqual({
      date: "22 BBY",
      dateValue: -22,
      endDate: null,
      endDateValue: null,
    });
  });

  it("makes a span into a point at its end when its start is dragged past the end", () => {
    expect(
      dragPlacement({ start: -22, end: -19 }, "start", 6, "whole", starWars),
    ).toEqual({ start: -19, end: null });
  });

  it("keeps a point a point when its end handle is dragged left", () => {
    expect(
      dragPlacement({ start: 0, end: null }, "end", -3, "whole", starWars),
    ).toEqual({
      start: 0,
      end: null,
    });
  });
});
