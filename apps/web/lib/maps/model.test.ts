import { describe, expect, it } from "vitest";
import {
  endOnAStep,
  buildMapModel,
  eventsNear,
  groupsAt,
  pathLegs,
  placeOf,
  scenesNear,
  routeLine,
  storyAt,
  waypointInsertIndex,
} from "./model";
import { mapFixture } from "./test-fixtures";

const model = buildMapModel(mapFixture());

const groupNames = (at: number, includeDead = false) =>
  groupsAt(model, at, includeDead).map((group) => [
    group.pin.name,
    group.travelers.map((t) =>
      t.dead ? `${t.traveler.name} (dead)` : t.traveler.name,
    ),
  ]);

describe("groupsAt", () => {
  it("places travelers at the pinned place of their latest visit", () => {
    expect(groupNames(-10)).toEqual([["Tatooine", ["Luke", "Obi-Wan"]]]);
  });

  it("leaves out the dead, and a traveler who moved to a place off the map", () => {
    expect(groupNames(5)).toEqual([["Yavin 4", ["Han"]]]);
  });

  it("keeps a dead traveler at the place of death when asked to show the dead", () => {
    expect(groupNames(5, true)).toEqual([
      ["Death Star", ["Obi-Wan (dead)"]],
      ["Yavin 4", ["Han"]],
    ]);
  });
});

describe("placeOf", () => {
  it("names a place off the map", () => {
    expect(placeOf(model, "luke", 3)).toEqual({
      place: { id: "dagobah", name: "Dagobah", slug: "dagobah" },
      onMap: false,
      dead: false,
      goingTo: null,
    });
  });

  it("is null before a traveler's first visit", () => {
    expect(placeOf(model, "han", -1)).toBeNull();
  });
});

describe("pathLegs", () => {
  it("draws the legs between pinned places up to the time", () => {
    expect(
      pathLegs(model, "luke", 2).map((leg) => [leg.from.name, leg.to.name]),
    ).toEqual([["Tatooine", "Yavin 4"]]);
  });

  it("stops at a place off the map", () => {
    expect(
      pathLegs(model, "luke", 10).map((leg) => [leg.from.name, leg.to.name]),
    ).toEqual([["Tatooine", "Yavin 4"]]);
  });

  it("goes straight between places without a route", () => {
    expect(pathLegs(model, "luke", 2).map((leg) => leg.points)).toEqual([
      [
        { x: 0.2, y: 0.8 },
        { x: 0.8, y: 0.2 },
      ],
    ]);
  });

  it("follows a route backwards from its to end", () => {
    // The Dune Run is drawn from the Death Star to Tatooine; Obi-Wan
    // travels it from Tatooine.
    expect(pathLegs(model, "obi-wan", 0)).toEqual([
      expect.objectContaining({
        points: [
          { x: 0.2, y: 0.8 },
          { x: 0.3, y: 0.75 },
          { x: 0.4, y: 0.6 },
          { x: 0.5, y: 0.5 },
        ],
        route: expect.objectContaining({ id: "route-dune-run" }),
      }),
    ]);
  });
});

describe("events and scenes near a time", () => {
  it("lists events at pinned places within the tolerance", () => {
    expect(eventsNear(model, 0.5, 1).map((e) => e.name)).toEqual([
      "Battle of Yavin",
      "Duel on the Death Star",
    ]);
  });

  it("leaves out events at places off the map", () => {
    expect(eventsNear(model, 3, 0.5)).toEqual([]);
  });

  it("lists scenes at pinned places within the tolerance", () => {
    expect(scenesNear(model, 0, 0).map((s) => s.title)).toEqual([
      "The throne room",
    ]);
  });

  it("lists everything set at a place in timeline order", () => {
    expect(
      storyAt(model, "yavin").map((item) =>
        item.kind === "event" ? item.event.name : item.scene.title,
      ),
    ).toEqual(["Battle of Yavin", "The throne room"]);
  });
});

describe("route lines", () => {
  const route = model.routesById.get("route-dune-run")!;

  it("runs from the from pin through the waypoints to the to pin", () => {
    expect(routeLine(model, route)).toEqual([
      { x: 0.5, y: 0.5 },
      { x: 0.4, y: 0.6 },
      { x: 0.3, y: 0.75 },
      { x: 0.2, y: 0.8 },
    ]);
  });

  it("puts a clicked point between the waypoints of the nearest segment", () => {
    const line = routeLine(model, route)!;
    const size = { width: 2000, height: 1000 };

    expect(waypointInsertIndex(line, { x: 0.45, y: 0.55 }, size)).toBe(0);
    expect(waypointInsertIndex(line, { x: 0.35, y: 0.68 }, size)).toBe(1);
    expect(waypointInsertIndex(line, { x: 0.25, y: 0.78 }, size)).toBe(2);
  });
});

describe("endOnAStep", () => {
  it("moves the end forward to the first whole step after it", () => {
    // 2 March to 4 April 1492 in years, with the slider's 0.002-year step.
    const range = endOnAStep(
      { start: 1492.1666666666667, end: 1492.2568306010928 },
      0.002,
    );
    expect(range.start).toBe(1492.1666666666667);
    expect(range.end).toBeGreaterThanOrEqual(1492.2568306010928);
    expect(range.end).toBeLessThan(1492.2568306010928 + 0.002);
    expect(Math.round((range.end - range.start) / 0.002)).toBe(46);
  });

  it("keeps an end that is already a whole number of steps away", () => {
    expect(endOnAStep({ start: -19, end: 4 }, 0.5)).toEqual({
      start: -19,
      end: 4,
    });
  });
});
