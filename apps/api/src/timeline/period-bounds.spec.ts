import { describe, expect, it } from "vitest";
import {
  assertPeriodOrder,
  boundMoment,
  checkBound,
  type BoundEvent,
  type StoredBound,
} from "./period-bounds";
import { pointAt } from "@loreum/references";
import type { CalendarLabels, StatusCalendar } from "./era-calendar";

const labels: CalendarLabels = {
  prefix: null,
  suffix: " BBY",
  beforeZeroPrefix: null,
  beforeZeroSuffix: null,
  zeroSide: "after",
};

const standard: StatusCalendar = { mode: "standard", labels, months: null };
const custom: StatusCalendar = { mode: "custom", labels, months: null };

const subject = 'the relationship "Father of"';

const noEvents = new Map<string, BoundEvent>();

describe("checkBound", () => {
  it("refuses a bound that sets both an event and a date", () => {
    expect(() =>
      checkBound(
        { eventId: "e1", date: "2020-01-01" },
        "start",
        subject,
        standard,
        noEvents,
        null,
      ),
    ).toThrow(
      'The start of the relationship "Father of" is either an event (eventId) or a date, not both.',
    );
  });

  it("accepts a custom dateValue and labels it with the calendar", () => {
    expect(
      checkBound({ dateValue: 19 }, "start", subject, custom, noEvents, null),
    ).toEqual({
      eventId: null,
      date: "19 BBY",
      dateValue: 19,
      dateWritten: null,
      at: pointAt(19),
    });
  });

  it("returns null for a bound with no event or date", () => {
    expect(checkBound({}, "end", subject, custom, noEvents, null)).toBeNull();
  });
});

describe("assertPeriodOrder", () => {
  it("refuses an end before the start", () => {
    expect(() => assertPeriodOrder(pointAt(10), pointAt(5), subject)).toThrow(
      'The period of the relationship "Father of" ends before it starts.',
    );
  });

  it("accepts an end at the same position as the start", () => {
    expect(() =>
      assertPeriodOrder(pointAt(10), pointAt(10), subject),
    ).not.toThrow();
  });

  it("accepts a period with an open side", () => {
    expect(() => assertPeriodOrder(pointAt(10), null, subject)).not.toThrow();
    expect(() => assertPeriodOrder(null, pointAt(5), subject)).not.toThrow();
  });
});

describe("boundMoment", () => {
  it("returns undefined for a standard-calendar date that is not ISO", () => {
    const bound: StoredBound = {
      event: null,
      date: "long ago",
      dateValue: null,
      dateWritten: null,
      detachedEventId: null,
    };
    expect(boundMoment(bound, "start", standard)).toBeUndefined();
  });

  it("places an end bound at the end of its event", () => {
    const bound: StoredBound = {
      event: {
        id: "e1",
        name: "The war",
        date: "10",
        dateValue: 10,
        dateWritten: null,
        endDate: "20",
        endDateValue: 20,
        endDateWritten: null,
      },
      date: null,
      dateValue: null,
      dateWritten: null,
      detachedEventId: null,
    };
    expect(boundMoment(bound, "end", custom)).toEqual(pointAt(20));
    expect(boundMoment(bound, "start", custom)).toEqual(pointAt(10));
  });
});
