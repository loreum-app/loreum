import { describe, expect, it } from "vitest";
import type { GalaxyCalendar } from "@loreum/types";
import { mapFixture } from "./test-fixtures";
import { atEvent, onDate, shape } from "./region-fixtures";
import {
  placedStart,
  rangeForShapes,
  startAtSlider,
  startName,
} from "./region-starts";

const custom = mapFixture().calendar;
const standard: GalaxyCalendar = {
  ...custom,
  timelineMode: "standard",
  timelineLabelSuffix: null,
  timelineBeforeZeroSuffix: null,
};
const event = (
  id: string,
  dates: { date?: string; dateValue?: number | null },
) => ({
  id,
  name: `Event ${id}`,
  date: "",
  dateValue: null,
  endDate: null,
  endDateValue: null,
  ...dates,
});

describe("the start for a change at the slider", () => {
  const events = [
    event("near", { dateValue: 0.2 }),
    event("far", { dateValue: 3 }),
    event("undated", { dateValue: null }),
  ];

  it("is the event the slider stops at, where the event is", () => {
    expect(startAtSlider(0, 0.5, events, custom)).toEqual({
      at: 0.2,
      start: {
        eventId: "near",
        eventName: "Event near",
        eventDate: "",
        eventDateWritten: null,
        date: null,
        dateValue: null,
        dateWritten: null,
        needsEvent: false,
      },
    });
  });

  it("is the slider's date in the world's calendar when no event is there", () => {
    const start = startAtSlider(-2, 0.5, events, custom);
    expect(start.at).toBe(-2);
    expect(start.start).toMatchObject({
      eventId: null,
      date: "2 BBY",
      dateValue: -2,
    });
    expect(startName(start, custom)).toBe("2 BBY");
  });

  it("is a day in a standard calendar, placed where that day begins", () => {
    const start = startAtSlider(2024.5, 0.01, [], standard);
    expect(start.start?.date).toBe("2024-07-02");
    expect(start).toEqual(placedStart({ date: "2024-07-02" }, [], standard));
    // 2024 has 366 days, and 2 July is the 183rd after 1 January.
    expect(start.at).toBeCloseTo(2024 + 183 / 366, 10);
  });

  it("refuses an event the calendar can't place", () => {
    expect(placedStart({ eventId: "undated" }, events, custom)).toBeNull();
  });
});

describe("the slider's range while a region is edited", () => {
  const first = shape("s1", []);

  it("grows by whole steps to reach a later change and a time before the first", () => {
    expect(
      rangeForShapes(
        { start: 0, end: 10 },
        [
          first,
          shape("s2", [], onDate(0), 0),
          shape("s3", [], onDate(11.2), 11.2),
        ],
        0.5,
      ),
    ).toEqual({ start: -0.5, end: 11.5 });
  });

  it("exists for a dated change in a world with no dated events", () => {
    expect(rangeForShapes(null, [first], 1)).toBeNull();
    expect(
      rangeForShapes(null, [first, shape("s2", [], onDate(430), 430)], 1),
    ).toEqual({ start: 429, end: 430 });
  });

  it("stays the same for changes inside it and ones that can't be placed", () => {
    const range = { start: 0, end: 10 };
    expect(
      rangeForShapes(
        range,
        [
          first,
          shape("s2", [], onDate(5), 5),
          shape("s3", [], atEvent("e", "E"), null),
        ],
        1,
      ),
    ).toEqual(range);
  });
});
