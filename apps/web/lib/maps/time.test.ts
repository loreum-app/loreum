import { afterEach, describe, expect, it } from "vitest";
import { formatIsoDate, parseIsoDate } from "@/lib/timeline-dates";
import { travelersAt } from "./journey";
import { buildMapModel } from "./model";
import { mapFixture } from "./test-fixtures";
import { chartValueAt, formatMapTime, positionOf } from "./time";

// The API places 10 June 2024 at 161 days into the 366 days of 2024,
// measured in UTC (apps/api/src/timeline/era-calendar.ts).
const JUNE_10_2024 = 2024 + 161 / 366;

const originalTimeZone = process.env.TZ;

function inTimeZone(zone: string) {
  process.env.TZ = zone;
}

afterEach(() => {
  if (originalTimeZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimeZone;
});

describe("map positions of days in a daylight-saving time zone", () => {
  it("places a picked day where the API places an event on that day", () => {
    // New York is an hour nearer UTC in June than on 1 January.
    inTimeZone("America/New_York");
    const day = parseIsoDate("2024-06-10")!;

    expect(positionOf(day, "standard")).toBeCloseTo(JUNE_10_2024, 12);
  });

  it("reads a position the API gave back as the same day", () => {
    inTimeZone("America/New_York");

    expect(formatIsoDate(chartValueAt(JUNE_10_2024, "standard"))).toBe(
      "2024-06-10",
    );
  });

  it("shows a position as its day where clocks go back between January and June", () => {
    inTimeZone("Australia/Sydney");
    const calendar = { ...mapFixture().calendar, timelineMode: "standard" };

    expect(formatMapTime(JUNE_10_2024, calendar)).toBe("Jun 10, 2024");
  });

  it("offers a traveler who arrived on a day to leave from there that day", () => {
    inTimeZone("America/New_York");
    const view = mapFixture();
    view.visits.push({
      entityId: "luke",
      locationId: "yavin",
      at: JUNE_10_2024,
      source: { kind: "event", id: "e-arrival" },
      journey: null,
    });
    const model = buildMapModel(view);
    const leaves = positionOf(parseIsoDate("2024-06-10")!, "standard");

    expect(travelersAt(model, ["luke"], "yavin", leaves)).toEqual({
      here: ["luke"],
      unplaced: [],
    });
  });
});

describe("map positions in a custom calendar", () => {
  it("uses the calendar's own values", () => {
    expect(positionOf(-19.5, "custom")).toBe(-19.5);
    expect(chartValueAt(-19.5000000001, "custom")).toBe(-19.5);
  });
});
