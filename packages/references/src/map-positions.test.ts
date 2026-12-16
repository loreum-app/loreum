import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  countVisits,
  lifeForMap,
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
      },
      {
        entityId: "leia",
        locationId: "alderaan",
        since: -1,
        source: { kind: "event", id: "leia@alderaan" },
        dead: false,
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
