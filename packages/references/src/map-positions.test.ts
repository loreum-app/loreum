import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  countVisits,
  departureAt,
  distanceAcrossFor,
  journeyRoutesByEvent,
  lifeForMap,
  lineLength,
  pointAlong,
  positionsAt,
  routesByEnds,
  travelLeg,
  travelPath,
  type MapLife,
  type MapVisit,
} from "./map-positions";

const visit = (
  entityId: string,
  locationId: string,
  at: number,
  id = `${entityId}@${locationId}`,
): MapVisit => ({ entityId, locationId, at, source: { kind: "event", id } });

const noLives = new Map<string, MapLife>();

describe("positions at a time", () => {
  const visits = [
    visit("luke", "tatooine", -19),
    visit("luke", "yavin", 0),
    visit("luke", "hoth", 3),
    visit("leia", "alderaan", -1),
  ];

  it("places each entity at the location of its latest visit at or before the time", () => {
    const counted = countVisits(visits, noLives);
    assert.deepEqual(positionsAt(counted, noLives, 1), [
      {
        entityId: "luke",
        locationId: "yavin",
        since: 0,
        source: { kind: "event", id: "luke@yavin" },
        dead: false,
        journey: null,
      },
      {
        entityId: "leia",
        locationId: "alderaan",
        since: -1,
        source: { kind: "event", id: "leia@alderaan" },
        dead: false,
        journey: null,
      },
    ]);
  });

  it("counts a visit exactly at the time", () => {
    const counted = countVisits(visits, noLives);
    assert.deepEqual(
      positionsAt(counted, noLives, 3).map((p) => [p.entityId, p.locationId]),
      [
        ["luke", "hoth"],
        ["leia", "alderaan"],
      ],
    );
  });

  it("leaves out entities that have not visited anywhere yet", () => {
    const counted = countVisits(visits, noLives);
    assert.deepEqual(
      positionsAt(counted, noLives, -5).map((p) => p.entityId),
      ["luke"],
    );
  });

  it("orders visits by time whatever order they were given in", () => {
    const counted = countVisits(
      [visit("han", "bespin", 3), visit("han", "tatooine", -10)],
      noLives,
    );
    assert.equal(positionsAt(counted, noLives, 0)[0]!.locationId, "tatooine");
    assert.equal(positionsAt(counted, noLives, 4)[0]!.locationId, "bespin");
  });
});

describe("dead characters", () => {
  // Obi-Wan dies on the Death Star at 0 and appears in later events.
  const visits = [
    visit("obi-wan", "tatooine", -10),
    visit("obi-wan", "death-star", 0),
    visit("obi-wan", "hoth", 3),
    visit("obi-wan", "dagobah", 3.5),
  ];
  const lives = new Map<string, MapLife>([
    ["obi-wan", { deaths: [{ at: 0, until: null }] }],
  ]);

  it("keeps a character at the place of their death after later events", () => {
    const counted = countVisits(visits, lives);
    assert.deepEqual(positionsAt(counted, lives, 4), [
      {
        entityId: "obi-wan",
        locationId: "death-star",
        since: 0,
        source: { kind: "event", id: "obi-wan@death-star" },
        dead: true,
        journey: null,
      },
    ]);
  });

  it("marks a character alive before their death", () => {
    const counted = countVisits(visits, lives);
    assert.equal(positionsAt(counted, lives, -1)[0]!.dead, false);
  });

  it("moves a character again after a return undoes the death", () => {
    const returned = new Map<string, MapLife>([
      ["obi-wan", { deaths: [{ at: 0, until: 3.5 }] }],
    ]);
    const counted = countVisits(visits, returned);
    assert.deepEqual(
      counted.get("obi-wan")!.map((v) => v.locationId),
      ["tatooine", "death-star", "dagobah"],
    );
    assert.deepEqual(
      positionsAt(counted, returned, 4).map((p) => [p.locationId, p.dead]),
      [["dagobah", false]],
    );
  });
});

describe("travel paths", () => {
  it("lists the places in order up to the time, merging repeated stays", () => {
    const counted = countVisits(
      [
        visit("luke", "tatooine", -19, "a"),
        visit("luke", "tatooine", -1, "b"),
        visit("luke", "yavin", 0, "c"),
        visit("luke", "hoth", 3, "d"),
        visit("luke", "dagobah", 3.2, "e"),
      ],
      noLives,
    );
    assert.deepEqual(
      travelPath(counted.get("luke")!, 3).map((v) => v.source.id),
      ["a", "c", "d"],
    );
  });

  it("is empty before the first visit", () => {
    const counted = countVisits([visit("luke", "tatooine", -19)], noLives);
    assert.deepEqual(travelPath(counted.get("luke")!, -20), []);
  });
});

describe("lives for maps", () => {
  it("counts a death when no birth is recorded", () => {
    assert.deepEqual(lifeForMap([{ status: "Deceased", position: 0 }]), {
      deaths: [{ at: 0, until: null }],
    });
  });

  it("ends a death at a return and ignores other statuses", () => {
    assert.deepEqual(
      lifeForMap([
        { status: "Returned", position: 35 },
        { status: "Alive", position: 35 },
        { status: "Born", position: -84 },
        { status: "Deceased", position: 4 },
        { status: "Died", position: 35.5 },
      ]),
      {
        deaths: [
          { at: 4, until: 35 },
          { at: 35.5, until: null },
        ],
      },
    );
  });

  it("does not count a second end while already dead", () => {
    assert.deepEqual(
      lifeForMap([
        { status: "Destroyed", position: 0 },
        { status: "Destroyed", position: 2 },
      ]),
      { deaths: [{ at: 0, until: null }] },
    );
  });
});

describe("travel legs on a map", () => {
  const tatooine = { entityId: "tatooine", x: 0.1, y: 0.8 };
  const mosEisley = { entityId: "mos-eisley", x: 0.3, y: 0.6 };
  const anchorhead = { entityId: "anchorhead", x: 0.5, y: 0.9 };
  const desertRoad = {
    id: "desert-road",
    fromEntityId: "mos-eisley",
    toEntityId: "tatooine",
    waypoints: [
      { x: 0.25, y: 0.62 },
      { x: 0.15, y: 0.7 },
    ],
  };
  const routes = routesByEnds([desertRoad]);

  it("follows a route from its from end to its to end", () => {
    assert.deepEqual(travelLeg(mosEisley, tatooine, routes), {
      points: [
        { x: 0.3, y: 0.6 },
        { x: 0.25, y: 0.62 },
        { x: 0.15, y: 0.7 },
        { x: 0.1, y: 0.8 },
      ],
      route: desertRoad,
    });
  });

  it("follows a route backwards when traveling from its to end", () => {
    assert.deepEqual(travelLeg(tatooine, mosEisley, routes), {
      points: [
        { x: 0.1, y: 0.8 },
        { x: 0.15, y: 0.7 },
        { x: 0.25, y: 0.62 },
        { x: 0.3, y: 0.6 },
      ],
      route: desertRoad,
    });
  });

  it("leaves the route's own waypoints in their order after a backwards leg", () => {
    travelLeg(tatooine, mosEisley, routes);
    assert.deepEqual(desertRoad.waypoints, [
      { x: 0.25, y: 0.62 },
      { x: 0.15, y: 0.7 },
    ]);
  });

  it("goes straight between places without a route", () => {
    assert.deepEqual(travelLeg(mosEisley, anchorhead, routes), {
      points: [
        { x: 0.3, y: 0.6 },
        { x: 0.5, y: 0.9 },
      ],
      route: null,
    });
  });
});

describe("journeys", () => {
  // John leaves the village at 10 for the woods and arrives at 14.
  const departure: MapVisit = {
    entityId: "john",
    locationId: "village",
    at: 10,
    source: { kind: "event", id: "journey-to-the-woods" },
    journey: { toLocationId: "woods", arrives: 14 },
  };
  const arrival = visit("john", "woods", 14, "journey-to-the-woods");

  it("puts a traveler part way along a journey in proportion to the time passed", () => {
    const counted = countVisits([departure, arrival], noLives);
    assert.deepEqual(positionsAt(counted, noLives, 11), [
      {
        entityId: "john",
        locationId: "village",
        since: 10,
        source: { kind: "event", id: "journey-to-the-woods" },
        dead: false,
        journey: {
          eventId: "journey-to-the-woods",
          toLocationId: "woods",
          progress: 0.25,
        },
      },
    ]);
  });

  it("puts the traveler at the destination once the journey arrives", () => {
    const counted = countVisits([departure, arrival], noLives);
    const [position] = positionsAt(counted, noLives, 14);
    assert.deepEqual(
      [position?.locationId, position?.journey],
      ["woods", null],
    );
  });

  it("ends a journey early at a visit recorded on the way", () => {
    const counted = countVisits(
      [departure, visit("john", "river", 12), arrival],
      noLives,
    );
    const [position] = positionsAt(counted, noLives, 13);
    assert.deepEqual(
      [position?.locationId, position?.journey],
      ["river", null],
    );
  });

  it("keeps a traveler halfway along a journey whose arrival isn't told", () => {
    const untold: MapVisit = {
      ...departure,
      journey: { toLocationId: "woods", arrives: null },
    };
    const counted = countVisits([untold], noLives);
    assert.deepEqual(
      [10, 11, 40].map((at) => positionsAt(counted, noLives, at)[0]?.journey),
      [10, 11, 40].map(() => ({
        eventId: "journey-to-the-woods",
        toLocationId: "woods",
        progress: 0.5,
      })),
    );
  });

  it("keeps a traveler who died on the way where they died", () => {
    const lives = new Map([["john", { deaths: [{ at: 12, until: null }] }]]);
    const counted = countVisits([departure, arrival], lives);
    const [position] = positionsAt(counted, lives, 20);
    assert.deepEqual(position, {
      entityId: "john",
      locationId: "village",
      since: 10,
      source: { kind: "event", id: "journey-to-the-woods" },
      dead: true,
      journey: {
        eventId: "journey-to-the-woods",
        toLocationId: "woods",
        progress: 0.5,
      },
    });
  });

  describe("legs", () => {
    const village = { entityId: "village", x: 0.1, y: 0.1 };
    const woods = { entityId: "woods", x: 0.9, y: 0.1 };
    const road = {
      id: "road",
      fromEntityId: "village",
      toEntityId: "woods",
      waypoints: [{ x: 0.5, y: 0.2 }],
      eventId: null,
    };
    const byRiver = {
      id: "by-river",
      fromEntityId: "village",
      toEntityId: "woods",
      waypoints: [{ x: 0.5, y: 0.9 }],
      eventId: "journey-1",
    };
    const overHills = {
      id: "over-hills",
      fromEntityId: "village",
      toEntityId: "woods",
      waypoints: [{ x: 0.5, y: 0 }],
      eventId: "journey-2",
    };
    const all = [road, byRiver, overHills];
    const roads = routesByEnds(all);
    const journeys = journeyRoutesByEvent(all);

    it("follows the journey's own route over the road", () => {
      assert.deepEqual(
        travelLeg(village, woods, roads, journeys.get("journey-1")),
        {
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.5, y: 0.9 },
            { x: 0.9, y: 0.1 },
          ],
          route: byRiver,
        },
      );
    });

    it("lets two journeys between the same places take different ways", () => {
      assert.deepEqual(
        travelLeg(village, woods, roads, journeys.get("journey-2")).points,
        [
          { x: 0.1, y: 0.1 },
          { x: 0.5, y: 0 },
          { x: 0.9, y: 0.1 },
        ],
      );
    });

    it("follows the road when the journey has no route on the map", () => {
      assert.deepEqual(travelLeg(village, woods, roads, null).route, road);
    });

    it("ignores a journey route that no longer joins the leg's places", () => {
      const elsewhere = { entityId: "castle", x: 0.5, y: 0.5 };
      assert.deepEqual(
        travelLeg(village, elsewhere, roads, journeys.get("journey-1")),
        {
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.5, y: 0.5 },
          ],
          route: null,
        },
      );
    });

    it("leaves journeys' routes out of the roads", () => {
      assert.deepEqual([...roads.values()], [road]);
    });
  });
});

describe("setting out on a journey", () => {
  // John and Chris arrive in the woods at 14 from a journey that left at 10;
  // Tammy stays in the village and dies there at 20; Ann has no place yet.
  const visits: MapVisit[] = [
    {
      entityId: "john",
      locationId: "village",
      at: 10,
      source: { kind: "event", id: "to-the-woods" },
      journey: { toLocationId: "woods", arrives: 14 },
    },
    visit("john", "woods", 14, "to-the-woods"),
    visit("chris", "woods", 14, "to-the-woods"),
    visit("tammy", "village", 1),
  ];
  const lives = new Map<string, MapLife>([
    ["tammy", { deaths: [{ at: 20, until: null }] }],
  ]);
  const counted = countVisits(visits, lives);

  it("leaves from where the party arrived on the day it arrived", () => {
    assert.deepEqual(departureAt(counted, lives, ["john", "chris"], 14), {
      fromLocationId: "woods",
      problems: [],
    });
  });

  it("lets a traveler with no place yet join the others", () => {
    assert.deepEqual(departureAt(counted, lives, ["ann", "chris"], 15), {
      fromLocationId: "woods",
      problems: [],
    });
  });

  it("names who is still on the way, who is dead, and who is where", () => {
    assert.deepEqual(departureAt(counted, lives, ["john", "tammy"], 12), {
      fromLocationId: null,
      problems: [
        { kind: "on the way", entityId: "john", toLocationId: "woods" },
      ],
    });
    assert.deepEqual(departureAt(counted, lives, ["tammy"], 21), {
      fromLocationId: null,
      problems: [{ kind: "dead", entityId: "tammy" }],
    });
    assert.deepEqual(
      departureAt(counted, lives, ["john", "tammy", "chris"], 15),
      {
        fromLocationId: null,
        problems: [
          { kind: "apart", entityIds: ["john", "chris"], locationId: "woods" },
          { kind: "apart", entityIds: ["tammy"], locationId: "village" },
        ],
      },
    );
  });
});

describe("distances on a map", () => {
  // A 200 x 100 pixel image that is 50 miles across.
  const size = { width: 200, height: 100 };

  it("measures a line in the map's unit, counting height in proportion to width", () => {
    // 3-4-5 in pixels: 60 across and 80 down is 100 pixels, half the width.
    const points = [
      { x: 0, y: 0 },
      { x: 0.3, y: 0.8 },
    ];
    assert.equal(lineLength(points, size, 50), 25);
  });

  it("adds the segments of a line with several points", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.5, y: 0 },
      { x: 0.5, y: 1 },
    ];
    // 100 pixels then 100 pixels of a 200-pixel width.
    assert.equal(lineLength(points, size, 50), 50);
  });

  it("finds the distance across the image from a line of known length", () => {
    assert.equal(
      distanceAcrossFor({ x: 0, y: 0 }, { x: 0.3, y: 0.8 }, 10, size),
      20,
    );
  });

  it("has no scale from a line of no length", () => {
    assert.equal(
      distanceAcrossFor({ x: 0.2, y: 0.2 }, { x: 0.2, y: 0.2 }, 10, size),
      null,
    );
  });

  it("finds the point a share of the way along a line by its length", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.5, y: 0 },
      { x: 0.5, y: 1 },
    ];
    assert.deepEqual(pointAlong(points, 0.75, size), { x: 0.5, y: 0.5 });
  });
});
