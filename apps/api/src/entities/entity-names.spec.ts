import { describe, it, expect } from "vitest";
import { periodPositions } from "../timeline/period-bounds";
import type { StatusCalendar, TimelineMode } from "../timeline/era-calendar";
import {
  nameAt,
  periodOf as momentsOf,
  type EntityNameRow,
} from "./entity-names";

/** A world's calendar without months. */
const calendar = (mode: TimelineMode): StatusCalendar => ({
  mode,
  labels: {
    prefix: null,
    suffix: null,
    beforeZeroPrefix: null,
    beforeZeroSuffix: null,
    zeroSide: "after",
  },
  months: null,
});

/** A name's period in positions. */
function periodOf(row: EntityNameRow, mode: TimelineMode) {
  const period = momentsOf(row, calendar(mode));
  return period && periodPositions(period);
}

/** A stored name with no period; tests add the ends they need. */
function row(name: string, ends: Partial<EntityNameRow> = {}): EntityNameRow {
  return {
    id: name,
    entityId: "anakin",
    name,
    slug: null,
    position: 0,
    secret: false,
    startEventId: null,
    startDate: null,
    startDateValue: null,
    startDateWritten: null,
    endEventId: null,
    endDate: null,
    endDateValue: null,
    endDateWritten: null,
    startDetachedEventId: null,
    endDetachedEventId: null,
    startEvent: null,
    endEvent: null,
    ...ends,
  };
}

function event(id: string, date: string, endDate: string | null = null) {
  return {
    id,
    name: id,
    date,
    dateValue: null,
    dateWritten: null,
    endDate,
    endDateValue: null,
    endDateWritten: null,
  };
}

/** The name that applies on an ISO date in a standard-calendar world. */
function standardNameOn(rows: EntityNameRow[], isoDate: string) {
  const at = periodOf(row("probe", { startDate: isoDate }), "standard")!.start!;
  return nameAt(
    rows.map((r) => ({ name: r.name, period: periodOf(r, "standard") })),
    at,
  );
}

describe("the other name that applies at a date", () => {
  const vader = row("Darth Vader", {
    startDate: "0019-01-01",
    endDate: "0023-12-31",
  });

  it("applies no other name before the period starts", () => {
    expect(standardNameOn([vader], "0018-12-31")).toBeNull();
  });

  it("applies the name on the first and last day of the period and between", () => {
    expect(standardNameOn([vader], "0019-01-01")).toBe("Darth Vader");
    expect(standardNameOn([vader], "0021-06-15")).toBe("Darth Vader");
    expect(standardNameOn([vader], "0023-12-31")).toBe("Darth Vader");
  });

  it("applies no other name after the period ends", () => {
    expect(standardNameOn([vader], "0024-01-01")).toBeNull();
  });

  it("applies a period with no start to every date up to its end", () => {
    const youngName = row("Ani", { endDate: "0010-12-31" });
    expect(standardNameOn([youngName], "-0500-01-01")).toBe("Ani");
    expect(standardNameOn([youngName], "0011-01-01")).toBeNull();
  });

  it("applies a period with no end to every date from its start", () => {
    const ghost = row("Force ghost", { startDate: "0024-01-01" });
    expect(standardNameOn([ghost], "0023-12-31")).toBeNull();
    expect(standardNameOn([ghost], "3000-01-01")).toBe("Force ghost");
  });

  it("never applies a name that has no period", () => {
    expect(standardNameOn([row("Chosen One")], "0021-01-01")).toBeNull();
  });

  it("applies the name whose period started last when two periods overlap, in any order", () => {
    const lord = row("Lord Vader", { startDate: "0020-01-01" });
    expect(standardNameOn([lord, vader], "0021-01-01")).toBe("Lord Vader");
    expect(standardNameOn([vader, lord], "0021-01-01")).toBe("Lord Vader");
  });

  it("applies the first listed name when two overlapping periods start together", () => {
    const sith = row("Sith Lord", { startDate: "0019-01-01" });
    expect(standardNameOn([sith, vader], "0021-01-01")).toBe("Sith Lord");
    expect(standardNameOn([vader, sith], "0021-01-01")).toBe("Darth Vader");
  });

  it("starts a period where its start event starts and ends it where its end event ends", () => {
    const named = row("Darth Vader", {
      startEventId: "fall",
      startEvent: event("fall", "0019-05-01", "0019-05-03"),
      endEventId: "endor",
      endEvent: event("endor", "0023-03-01", "0023-03-04"),
    });
    expect(periodOf(named, "standard")).toEqual(
      periodOf(
        row("same dates", { startDate: "0019-05-01", endDate: "0023-03-04" }),
        "standard",
      ),
    );
  });

  it("uses dateValue positions in a custom-calendar world", () => {
    const named = row("The Silent One", {
      startDate: "Year 400",
      startDateValue: 400,
      endDate: "Year 450",
      endDateValue: 450,
    });
    const names = [{ name: named.name, period: periodOf(named, "custom") }];
    expect(periodOf(named, "custom")).toEqual({ start: 400, end: 450 });
    expect(nameAt(names, 399)).toBeNull();
    expect(nameAt(names, 425)).toBe("The Silent One");
    expect(nameAt(names, 451)).toBeNull();
  });

  it("skips a name whose end can't be placed in the world's calendar", () => {
    const named = row("Undated", {
      startEventId: "rumour",
      startEvent: event("rumour", "Long ago"),
    });
    expect(periodOf(named, "standard")).toBeNull();
  });
});
