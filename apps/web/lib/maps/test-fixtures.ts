import type { MapView } from "@loreum/types";

/**
 * A small custom-calendar galaxy: Tatooine, Yavin 4, and the Death Star are
 * pinned; Dagobah is not. Luke goes Tatooine (-19) → Yavin 4 (0) → Dagobah
 * (3); Obi-Wan goes Tatooine (-19) → Death Star (0), dies there, and appears
 * on Dagobah (3) after his death. Han is in a scene on Yavin 4 at 0. The
 * Dune Run is a route drawn from the Death Star to Tatooine.
 */
export function mapFixture(): MapView {
  const place = (id: string, name: string) => ({ id, name, slug: id });
  const pin = (id: string, name: string, x: number, y: number) => ({
    entityId: id,
    name,
    slug: id,
    x,
    y,
    waypoint: false,
    layerId: null,
    maps: [],
  });
  const event = (
    id: string,
    name: string,
    at: number,
    locationId: string,
    entityIds: string[],
  ) => ({
    id,
    name,
    start: at,
    end: at,
    significance: "major" as const,
    eraId: null,
    locationId,
    fromLocationId: null,
    entityIds,
  });
  const visit = (
    entityId: string,
    locationId: string,
    at: number,
    id: string,
    kind: "event" | "scene" = "event",
  ) => ({ entityId, locationId, at, source: { kind, id }, journey: null });

  return {
    map: {
      id: "map-galaxy",
      slug: "the-galaxy",
      name: "The Galaxy",
      imageId: "image-1",
      width: 2000,
      height: 1000,
      location: null,
      pinCount: 3,
      distanceAcross: null,
      distanceUnit: null,
    },
    calendar: {
      timelineMode: "custom",
      timelineStart: null,
      timelineEnd: null,
      timelineLabelPrefix: null,
      timelineLabelSuffix: " ABY",
      timelineBeforeZeroPrefix: null,
      timelineBeforeZeroSuffix: " BBY",
      timelineZeroSide: "after",
      timelineCalendar: null,
      mapRange: null,
    },
    range: { start: -19, end: 3 },
    eras: [
      {
        id: "era-rebellion",
        slug: "rebellion",
        name: "Rebellion",
        color: "#ef4444",
        start: 0,
        end: 4,
      },
    ],
    pins: [
      pin("death-star", "Death Star", 0.5, 0.5),
      pin("tatooine", "Tatooine", 0.2, 0.8),
      pin("yavin", "Yavin 4", 0.8, 0.2),
    ],
    routes: [
      {
        id: "route-dune-run",
        fromEntityId: "death-star",
        toEntityId: "tatooine",
        name: "The Dune Run",
        waypoints: [
          { x: 0.4, y: 0.6 },
          { x: 0.3, y: 0.75 },
        ],
        eventId: null,
        layerId: null,
      },
    ],
    layers: [],
    regions: [],
    events: [
      event("e-birth", "Twins born", -19, "tatooine", ["luke", "obi-wan"]),
      event("e-yavin", "Battle of Yavin", 0, "yavin", ["luke"]),
      event("e-duel", "Duel on the Death Star", 0, "death-star", ["obi-wan"]),
      event("e-dagobah", "Training on Dagobah", 3, "dagobah", [
        "luke",
        "obi-wan",
      ]),
    ],
    scenes: [
      {
        id: "s-throne",
        title: "The throne room",
        at: 0,
        locationId: "yavin",
        work: { slug: "a-new-hope", title: "A New Hope" },
        entityIds: ["han"],
      },
    ],
    visits: [
      visit("luke", "tatooine", -19, "e-birth"),
      visit("obi-wan", "tatooine", -19, "e-birth"),
      visit("luke", "yavin", 0, "e-yavin"),
      visit("obi-wan", "death-star", 0, "e-duel"),
      visit("luke", "dagobah", 3, "e-dagobah"),
      visit("obi-wan", "dagobah", 3, "e-dagobah"),
      visit("han", "yavin", 0, "s-throne", "scene"),
    ],
    travelers: [
      { id: "han", slug: "han", name: "Han", type: "CHARACTER", deaths: [] },
      { id: "luke", slug: "luke", name: "Luke", type: "CHARACTER", deaths: [] },
      {
        id: "obi-wan",
        slug: "obi-wan",
        name: "Obi-Wan",
        type: "CHARACTER",
        deaths: [{ at: 0, until: null }],
      },
    ],
    locations: [
      place("dagobah", "Dagobah"),
      place("death-star", "Death Star"),
      place("tatooine", "Tatooine"),
      place("yavin", "Yavin 4"),
    ],
  };
}

/**
 * The galaxy with Han and Chewbacca, both on Yavin 4 from 0 ABY, travelling
 * together to Tatooine from 1 ABY to 3 ABY along the journey's own route,
 * which goes up to the top of the map and down the west edge.
 */
export function journeyFixture(): MapView {
  const view = mapFixture();
  view.travelers.push({
    id: "chewie",
    slug: "chewie",
    name: "Chewbacca",
    type: "CHARACTER",
    deaths: [],
  });
  view.scenes[0]!.entityIds.push("chewie");
  view.visits.push({
    entityId: "chewie",
    locationId: "yavin",
    at: 0,
    source: { kind: "scene", id: "s-throne" },
    journey: null,
  });
  view.events.push({
    id: "e-run",
    name: "The Kessel detour",
    start: 1,
    end: 3,
    significance: "minor",
    eraId: null,
    locationId: "tatooine",
    fromLocationId: "yavin",
    entityIds: ["han", "chewie"],
  });
  for (const entityId of ["han", "chewie"]) {
    view.visits.push(
      {
        entityId,
        locationId: "yavin",
        at: 1,
        source: { kind: "event", id: "e-run" },
        journey: { toLocationId: "tatooine", arrives: 3 },
      },
      {
        entityId,
        locationId: "tatooine",
        at: 3,
        source: { kind: "event", id: "e-run" },
        journey: null,
      },
    );
  }
  view.routes.push({
    id: "route-run",
    fromEntityId: "tatooine",
    toEntityId: "yavin",
    name: null,
    waypoints: [{ x: 0.2, y: 0.2 }],
    eventId: "e-run",
    layerId: null,
  });
  return view;
}
