import { describe, expect, it } from "vitest";
import type { StatusCalendar } from "../timeline/era-calendar";
import { isActive, storyMoment } from "./world-knowledge";

/** The real-world calendar. */
const standard: StatusCalendar = {
  mode: "standard",
  labels: {
    prefix: null,
    suffix: null,
    beforeZeroPrefix: null,
    beforeZeroSuffix: null,
    zeroSide: "after",
  },
  months: null,
};

const event = (id: string, date: string) => ({
  set: true,
  event: {
    id,
    name: id,
    date,
    dateValue: null,
    dateWritten: null,
    endDate: null,
    endDateValue: null,
    endDateWritten: null,
  },
  date: null,
  dateValue: null,
  dateWritten: null,
});
const at = (id: string, date: string) => storyMoment(event(id, date), standard);
const kept = (date: string) =>
  storyMoment(
    { set: true, event: null, date, dateValue: null, dateWritten: null },
    standard,
  );

describe("When a reveal has started", () => {
  it("has started without a moment of its own or a players' present", () => {
    expect(isActive(null, at("feast", "1300-01-01"))).toBe(true);
    expect(isActive(at("feast", "1300-01-01"), null)).toBe(true);
  });

  it("starts when the players' present reaches its moment", () => {
    const now = at("siege", "1200-01-01");

    expect(isActive(at("council", "1199-12-31"), now)).toBe(true);
    expect(isActive(at("duel", "1200-01-01"), now)).toBe(true);
    expect(isActive(at("feast", "1200-01-02"), now)).toBe(false);
  });

  it("compares the date a deleted event left behind like an event", () => {
    expect(isActive(kept("1100-01-01"), at("siege", "1200-01-01"))).toBe(true);
    expect(isActive(kept("1300-01-01"), at("siege", "1200-01-01"))).toBe(false);
    expect(isActive(at("siege", "1200-01-01"), kept("1100-01-01"))).toBe(false);
  });

  it("hasn't started when the calendar can't place one of the two", () => {
    expect(isActive(at("dream", "long ago"), at("siege", "1200-01-01"))).toBe(
      false,
    );
    expect(isActive(at("council", "1100-01-01"), kept("someday"))).toBe(false);
  });

  it("never starts when either moment was set and its event is lost", () => {
    const lost = storyMoment(
      {
        set: true,
        event: null,
        date: null,
        dateValue: null,
        dateWritten: null,
      },
      standard,
    );

    expect(isActive(lost, null)).toBe(false);
    expect(isActive(lost, at("feast", "1300-01-01"))).toBe(false);
    expect(isActive(at("council", "1100-01-01"), lost)).toBe(false);
    expect(isActive(lost, lost)).toBe(false);
    expect(isActive(null, lost)).toBe(true);
  });

  it("has started at the very event the players are at, even one without a place on the timeline", () => {
    expect(isActive(at("dream", "long ago"), at("dream", "long ago"))).toBe(
      true,
    );
  });
});
