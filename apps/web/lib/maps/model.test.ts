import { describe, expect, it } from "vitest";
import {
  endOnAStep,
  buildMapModel,
  eventInFocus,
  eventsNear,
  groupMovers,
  groupsAt,
  inFocus,
  journeysUnderWay,
  onTheWayAt,
  onTheWayGroups,
  pathLegs,
  placeOf,
  scenesNear,
  routeLine,
  shownRoutes,
  storyAt,
  waypointInsertIndex,
} from "./model";
import { journeyFixture, mapFixture } from "./test-fixtures";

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

describe("travelers on the way", () => {
  const journeys = buildMapModel(journeyFixture());
  const names = (group: { travelers: { traveler: { name: string } }[] }) =>
    group.travelers.map(({ traveler }) => traveler.name);

  it("groups travelers on the way by where they are going", () => {
    expect(
      onTheWayGroups(journeys, 2, false).map((group) => [
        group.to.name,
        names(group),
      ]),
    ).toEqual([["Tatooine", ["Chewbacca", "Han"]]]);
  });

  it("finds nobody on the way before the journey leaves or once it arrives", () => {
    expect(onTheWayGroups(journeys, 0.5, false)).toEqual([]);
    expect(onTheWayGroups(journeys, 3, false)).toEqual([]);
  });

  it("keeps a journey whose arrival isn't told under way at the story cutoff, with its travelers on the road", () => {
    // The public map ends the journey's event at the cutoff, 2 ABY, and
    // doesn't say when it arrives.
    const view = journeyFixture();
    const run = view.events.find((event) => event.id === "e-run")!;
    run.end = 2;
    view.visits = view.visits.flatMap((visit) => {
      if (visit.source.id !== "e-run") return [visit];
      return visit.journey
        ? [{ ...visit, journey: { ...visit.journey, arrives: null } }]
        : [];
    });
    const untold = buildMapModel(view);

    expect({
      underWay: journeysUnderWay(untold, 2).map((event) => event.id),
      onTheWay: onTheWayGroups(untold, 2, false).map((group) => [
        group.to.name,
        names(group),
      ]),
    }).toEqual({
      underWay: ["e-run"],
      onTheWay: [["Tatooine", ["Chewbacca", "Han"]]],
    });
  });

  it("ends a journey whose arrival is told at its end", () => {
    expect(journeysUnderWay(journeys, 3)).toEqual([]);
  });

  it("draws travelers on one journey at one point as one marker", () => {
    const markers = groupMovers(onTheWayAt(journeys, 2, false));

    expect(
      markers.map((marker) => ({
        key: marker.key,
        point: {
          x: Number(marker.point.x.toFixed(4)),
          y: Number(marker.point.y.toFixed(4)),
        },
        names: names(marker),
      })),
    ).toEqual([
      {
        key: "e-run@0.3500,0.2000",
        point: { x: 0.35, y: 0.2 },
        names: ["Chewbacca", "Han"],
      },
    ]);
  });

  it("keeps travelers at different points of one journey apart", () => {
    const [han, chewie] = onTheWayAt(journeys, 2, false).sort((a, b) =>
      a.traveler.name.localeCompare(b.traveler.name),
    );
    const behind = { ...chewie!, point: { x: 0.5, y: 0.2 } };

    expect(groupMovers([han!, behind]).map(names)).toEqual([
      ["Chewbacca"],
      ["Han"],
    ]);
  });
});

describe("focus", () => {
  const journeys = buildMapModel(journeyFixture());

  it("keeps only the people in focus and drops groups left empty", () => {
    expect(
      inFocus(groupsAt(journeys, 0.5, false), new Set(["han"])).map((group) => [
        group.pin.name,
        group.travelers.map(({ traveler }) => traveler.name),
      ]),
    ).toEqual([["Yavin 4", ["Han"]]]);
  });

  it("keeps every group when nobody is in focus", () => {
    const groups = groupsAt(journeys, 0.5, false);
    expect(inFocus(groups, null)).toEqual(groups);
  });

  it("counts a journey in focus when someone in focus travels on it", () => {
    const run = journeys.eventsById.get("e-run")!;
    expect(eventInFocus(run, new Set(["chewie", "luke"]))).toBe(true);
    expect(eventInFocus(run, new Set(["luke"]))).toBe(false);
    expect(eventInFocus(run, null)).toBe(true);
  });

  it("shows only journeys with someone in focus and dims roads they never travel", () => {
    const shown = shownRoutes(
      journeys,
      { roads: true, journeys: true },
      new Set(["luke"]),
    );
    expect({
      routes: shown.routes.map((route) => route.id),
      dimmed: [...shown.dimmedIds],
    }).toEqual({ routes: ["route-dune-run"], dimmed: ["route-dune-run"] });
  });

  it("leaves a road someone in focus travels undimmed", () => {
    const shown = shownRoutes(
      journeys,
      { roads: true, journeys: true },
      new Set(["obi-wan", "han"]),
    );
    expect({
      routes: shown.routes.map((route) => route.id),
      dimmed: [...shown.dimmedIds],
    }).toEqual({ routes: ["route-dune-run", "route-run"], dimmed: [] });
  });

  it("leaves out roads or journeys' routes the reader hid", () => {
    const ids = (show: { roads: boolean; journeys: boolean }) =>
      shownRoutes(journeys, show, null).routes.map((route) => route.id);
    expect(ids({ roads: false, journeys: true })).toEqual(["route-run"]);
    expect(ids({ roads: true, journeys: false })).toEqual(["route-dune-run"]);
  });
});
