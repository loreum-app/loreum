import { describe, expect, it } from "vitest";
import {
  assertPeriodOrder,
  boundPosition,
  checkBound,
  type BoundEvent,
  type CheckedBound,
  type StoredBound,
} from "./period-bounds";
import type { CalendarLabels } from "./era-calendar";

const labels: CalendarLabels = {
  prefix: null,
  suffix: " BBY",
  beforeZeroPrefix: null,
  beforeZeroSuffix: null,
  zeroSide: "after",
};

const subject = 'the relationship "Father of"';

const noEvents = new Map<string, BoundEvent>();

function checked(position: number): CheckedBound {
  return { eventId: null, date: null, dateValue: position, position };
}

describe("checkBound", () => {
  it("refuses a bound that sets both an event and a date", () => {
    expect(() =>
      checkBound(
        { eventId: "e1", date: "2020-01-01" },
        "start",
        subject,
        "standard",
        labels,
        noEvents,
      ),
    ).toThrow(
      'The start of the relationship "Father of" is either an event (eventId) or a date, not both.',
    );
  });

  it("accepts a custom dateValue and labels it with the calendar", () => {
    expect(
      checkBound(
        { dateValue: 19 },
        "start",
        subject,
        "custom",
        labels,
        noEvents,
      ),
    ).toEqual({
      eventId: null,
      date: "19 BBY",
      dateValue: 19,
      position: 19,
    });
  });

  it("returns null for a bound with no event or date", () => {
    expect(
      checkBound({}, "end", subject, "custom", labels, noEvents),
    ).toBeNull();
  });
});

describe("assertPeriodOrder", () => {
  it("refuses an end before the start", () => {
    expect(() => assertPeriodOrder(checked(10), checked(5), subject)).toThrow(
      'The period of the relationship "Father of" ends before it starts.',
    );
  });

  it("accepts an end at the same position as the start", () => {
    expect(() =>
      assertPeriodOrder(checked(10), checked(10), subject),
    ).not.toThrow();
  });

  it("accepts a period with an open side", () => {
    expect(() => assertPeriodOrder(checked(10), null, subject)).not.toThrow();
    expect(() => assertPeriodOrder(null, checked(5), subject)).not.toThrow();
  });
});

describe("boundPosition", () => {
  it("returns undefined for a standard-calendar date that is not ISO", () => {
    const bound: StoredBound = {
      event: null,
      date: "long ago",
      dateValue: null,
      detachedEventId: null,
    };
    expect(boundPosition(bound, "start", "standard")).toBeUndefined();
  });

  it("places an end bound at the end of its event", () => {
    const bound: StoredBound = {
      event: {
        id: "e1",
        name: "The war",
        date: "10",
        dateValue: 10,
        endDate: "20",
        endDateValue: 20,
      },
      date: null,
      dateValue: null,
      detachedEventId: null,
    };
    expect(boundPosition(bound, "end", "custom")).toBe(20);
    expect(boundPosition(bound, "start", "custom")).toBe(10);
  });
});
