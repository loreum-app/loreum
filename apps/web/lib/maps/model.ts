import {
  countVisits,
  journeyRoutesByEvent,
  lineLength,
  pointAlong,
  positionsAt,
  routesByEnds,
  travelLeg,
  travelPath,
  type CountedVisits,
  type MapLife,
  type MapPosition,
  type RoutesByEnds,
} from "@loreum/references";
import type {
  MapEvent,
  MapPin,
  MapPlace,
  MapPoint,
  MapRoute,
  MapScene,
  MapTraveler,
  MapView,
} from "@loreum/types";
import { sliderSteps } from "@/lib/galaxy/time";
import { withinTimeline } from "@/lib/galaxy/view-range";

/*
 * What a map shows at a point in the story, computed in the browser from the
 * map view so moving the time slider makes no requests. Where an entity is
 * follows the shared rule in @loreum/references (map-positions).
 */

export interface MapModel {
  view: MapView;
  /** The span the slider covers; null when nothing has a timeline position. */
  range: { start: number; end: number } | null;
  steps: { small: number; large: number };
  /** Where the slider opens. */
  openingAt: number;
  pinsById: ReadonlyMap<string, MapPin>;
  routesById: ReadonlyMap<string, MapRoute>;
  /** Roads by their ends; journeys' routes are in journeyRoutes. */
  routesByEnds: RoutesByEnds<MapRoute>;
  journeyRoutes: ReadonlyMap<string, MapRoute>;
  eventsById: ReadonlyMap<string, MapEvent>;
  placesById: ReadonlyMap<string, MapPlace>;
  travelersById: ReadonlyMap<string, MapTraveler>;
  lives: ReadonlyMap<string, MapLife>;
  counted: CountedVisits;
  /**
   * Journeys whose arrival isn't told: on the public map, those arriving
   * after the story cutoff, whose event ends at the cutoff.
   */
  untoldArrivals: ReadonlySet<string>;
}

export function buildMapModel(view: MapView): MapModel {
  const lives = new Map<string, MapLife>(
    view.travelers.map((traveler) => [
      traveler.id,
      { deaths: traveler.deaths },
    ]),
  );
  // The owner's opening range, as the relationship map uses it, when it
  // overlaps the timeline; otherwise all of it.
  const opening =
    withinTimeline(view.calendar.mapRange, view.range) ?? view.range;
  const steps = opening ? sliderSteps(opening) : { small: 1, large: 5 };
  const range = opening && endOnAStep(opening, steps.small);
  return {
    view,
    range,
    steps,
    openingAt: range?.start ?? 0,
    pinsById: new Map(view.pins.map((pin) => [pin.entityId, pin])),
    routesById: new Map(view.routes.map((route) => [route.id, route])),
    routesByEnds: routesByEnds(view.routes),
    journeyRoutes: journeyRoutesByEvent(view.routes),
    eventsById: new Map(view.events.map((event) => [event.id, event])),
    placesById: new Map(view.locations.map((place) => [place.id, place])),
    travelersById: new Map(view.travelers.map((t) => [t.id, t])),
    lives,
    counted: countVisits(view.visits, lives),
    untoldArrivals: new Set(
      view.visits.flatMap((visit) =>
        visit.journey && visit.journey.arrives === null
          ? [visit.source.id]
          : [],
      ),
    ),
  };
}

/** The travelers at one pinned place, by name. */
export interface PlaceGroup {
  pin: MapPin;
  travelers: { traveler: MapTraveler; dead: boolean }[];
}

/**
 * Who is at each pinned place at `at`, by place name. Travelers at places
 * not pinned on this map are left out, and so are the dead unless
 * `includeDead` is set. Travelers on the way on a journey are drawn on the
 * road instead (see onTheWayAt).
 */
export function groupsAt(
  model: MapModel,
  at: number,
  includeDead: boolean,
): PlaceGroup[] {
  const byPlace = new Map<string, PlaceGroup>();
  for (const position of positionsAt(model.counted, model.lives, at)) {
    if (position.dead && !includeDead) continue;
    if (position.journey && model.pinsById.has(position.journey.toLocationId)) {
      continue;
    }
    const pin = model.pinsById.get(position.locationId);
    const traveler = model.travelersById.get(position.entityId);
    if (!pin || !traveler) continue;
    const group = byPlace.get(pin.entityId) ?? { pin, travelers: [] };
    group.travelers.push({ traveler, dead: position.dead });
    byPlace.set(pin.entityId, group);
  }
  return [...byPlace.values()]
    .map((group) => ({
      ...group,
      travelers: group.travelers.sort((a, b) =>
        a.traveler.name.localeCompare(b.traveler.name),
      ),
    }))
    .sort((a, b) => a.pin.name.localeCompare(b.pin.name));
}

/** A traveler on the way on a journey, where the map draws it. */
export interface TravelerOnTheWay {
  traveler: MapTraveler;
  /** The journey's timeline event. */
  eventId: string;
  point: MapPoint;
  to: MapPin;
  dead: boolean;
}

/**
 * Travelers part way through a journey at `at` whose two places are pinned
 * here, at their point along the journey's leg (see travelLeg). The dead
 * are left out unless `includeDead` is set; a traveler who died on the way
 * stays where it died.
 */
export function onTheWayAt(
  model: MapModel,
  at: number,
  includeDead: boolean,
): TravelerOnTheWay[] {
  const size = model.view.map;
  const moving: TravelerOnTheWay[] = [];
  for (const position of positionsAt(model.counted, model.lives, at)) {
    const journey = position.journey;
    if (!journey || (position.dead && !includeDead)) continue;
    const from = model.pinsById.get(position.locationId);
    const to = model.pinsById.get(journey.toLocationId);
    const traveler = model.travelersById.get(position.entityId);
    if (!from || !to || !traveler) continue;
    const leg = travelLeg(
      from,
      to,
      model.routesByEnds,
      model.journeyRoutes.get(journey.eventId) ?? null,
    );
    moving.push({
      traveler,
      eventId: journey.eventId,
      point: pointAlong(leg.points, journey.progress, size),
      to,
      dead: position.dead,
    });
  }
  return moving.sort((a, b) => a.traveler.name.localeCompare(b.traveler.name));
}

/** The travelers on the way to one pinned place. */
export interface OnTheWayGroup {
  to: MapPin;
  travelers: { traveler: MapTraveler; dead: boolean }[];
}

/**
 * Who is on the way at `at` to each pinned place, by place name: the
 * travelers groupsAt leaves out because they are on the road. The dead are
 * left out unless `includeDead` is set.
 */
export function onTheWayGroups(
  model: MapModel,
  at: number,
  includeDead: boolean,
): OnTheWayGroup[] {
  const byPlace = new Map<string, OnTheWayGroup>();
  for (const position of positionsAt(model.counted, model.lives, at)) {
    if (!position.journey || (position.dead && !includeDead)) continue;
    const to = model.pinsById.get(position.journey.toLocationId);
    const traveler = model.travelersById.get(position.entityId);
    if (!to || !traveler) continue;
    const group = byPlace.get(to.entityId) ?? { to, travelers: [] };
    group.travelers.push({ traveler, dead: position.dead });
    byPlace.set(to.entityId, group);
  }
  return [...byPlace.values()]
    .map((group) => ({
      ...group,
      travelers: group.travelers.sort((a, b) =>
        a.traveler.name.localeCompare(b.traveler.name),
      ),
    }))
    .sort((a, b) => a.to.name.localeCompare(b.to.name));
}

/** Travelers drawn as one marker on the road. */
export interface MoverGroup {
  /** Stable while the group travels: its journey and where it is. */
  key: string;
  point: MapPoint;
  travelers: { traveler: MapTraveler; dead: boolean }[];
}

/**
 * Travelers on the way grouped into one marker each where they share a
 * journey and a point, so their names don't stack on top of each other.
 * Points are compared to a ten-thousandth of the image, so travelers on one
 * journey group together and one who died on the way stays apart. Keeps the
 * order of `movers`.
 */
export function groupMovers(movers: readonly TravelerOnTheWay[]): MoverGroup[] {
  const groups = new Map<string, MoverGroup>();
  for (const mover of movers) {
    const key = `${mover.eventId}@${mover.point.x.toFixed(4)},${mover.point.y.toFixed(4)}`;
    const group = groups.get(key) ?? { key, point: mover.point, travelers: [] };
    group.travelers.push({ traveler: mover.traveler, dead: mover.dead });
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** The travelers the map shows; null shows everyone. */
export type Focus = ReadonlySet<string> | null;

/** Groups with only the travelers in focus, leaving out groups left empty. */
export function inFocus<
  Group extends { travelers: { traveler: MapTraveler }[] },
>(groups: readonly Group[], focus: Focus): Group[] {
  if (!focus) return [...groups];
  return groups.flatMap((group) => {
    const travelers = group.travelers.filter(({ traveler }) =>
      focus.has(traveler.id),
    );
    return travelers.length > 0 ? [{ ...group, travelers }] : [];
  });
}

/** Whether an event, such as a journey, includes someone in focus. */
export function eventInFocus(event: MapEvent, focus: Focus): boolean {
  return !focus || event.entityIds.some((id) => focus.has(id));
}

/** Which routes the map draws, and which of those it dims. */
export interface ShownRoutes {
  routes: MapRoute[];
  dimmedIds: ReadonlySet<string>;
}

/**
 * The roads when `roads` is set and the journeys' routes when `journeys` is
 * set. With a focus, a journey's route shows only when the journey includes
 * someone in focus, and roads that nobody in focus travels along at any
 * time are dimmed.
 */
export function shownRoutes(
  model: MapModel,
  show: { roads: boolean; journeys: boolean },
  focus: Focus,
): ShownRoutes {
  const travelled = new Set<string>();
  if (focus) {
    for (const id of focus) {
      for (const leg of pathLegs(model, id, Number.POSITIVE_INFINITY)) {
        if (leg.route) travelled.add(leg.route.id);
      }
    }
  }
  const routes: MapRoute[] = [];
  const dimmedIds = new Set<string>();
  for (const route of model.view.routes) {
    if (route.eventId === null) {
      if (!show.roads) continue;
      routes.push(route);
      if (focus && !travelled.has(route.id)) dimmedIds.add(route.id);
    } else {
      const event = model.eventsById.get(route.eventId);
      if (!show.journeys || (focus && !(event && eventInFocus(event, focus)))) {
        continue;
      }
      routes.push(route);
    }
  }
  return { routes, dimmedIds };
}

/** Where a traveler is at `at`, pinned on this map or not; null before any visit. */
export function placeOf(
  model: MapModel,
  travelerId: string,
  at: number,
): {
  place: MapPlace | null;
  onMap: boolean;
  dead: boolean;
  /** Set while the traveler is on the way there on a journey. */
  goingTo: MapPlace | null;
} | null {
  const visits = model.counted.get(travelerId);
  if (!visits) return null;
  const [position] = positionsAt(
    new Map([[travelerId, visits]]),
    model.lives,
    at,
  );
  if (!position) return null;
  return {
    place: model.placesById.get(position.locationId) ?? null,
    onMap: model.pinsById.has(position.locationId),
    dead: position.dead,
    goingTo: position.journey
      ? (model.placesById.get(position.journey.toLocationId) ?? null)
      : null,
  };
}

/** One leg of a traveler's path as the map draws it. */
export interface PathLeg {
  from: MapPin;
  to: MapPin;
  /** From `from` to `to`, along the route between them when there is one. */
  points: MapPoint[];
  route: MapRoute | null;
}

/**
 * The legs of a traveler's path up to `at` that this map can draw: each
 * from one pinned place to the next, following the route drawn between
 * them (see travelLeg in @loreum/references). A stop at a place off the
 * map breaks the path there.
 */
export function pathLegs(
  model: MapModel,
  travelerId: string,
  at: number,
): PathLeg[] {
  const path = travelPath(model.counted.get(travelerId) ?? [], at);
  const legs: PathLeg[] = [];
  for (let index = 1; index < path.length; index++) {
    const from = model.pinsById.get(path[index - 1]!.locationId);
    const arrival = path[index]!;
    const to = model.pinsById.get(arrival.locationId);
    if (from && to) {
      const journeyRoute =
        arrival.source.kind === "event"
          ? (model.journeyRoutes.get(arrival.source.id) ?? null)
          : null;
      legs.push({
        from,
        to,
        ...travelLeg(from, to, model.routesByEnds, journeyRoute),
      });
    }
  }
  return legs;
}

/**
 * A route's whole line, from its `fromEntityId` pin through its waypoints
 * to its `toEntityId` pin; null when either end has no pin here.
 */
export function routeLine(model: MapModel, route: MapRoute): MapPoint[] | null {
  const from = model.pinsById.get(route.fromEntityId);
  const to = model.pinsById.get(route.toEntityId);
  if (!from || !to) return null;
  return [{ x: from.x, y: from.y }, ...route.waypoints, { x: to.x, y: to.y }];
}

/** Events at pinned places whose span comes within `tolerance` of `at`. */
export function eventsNear(
  model: MapModel,
  at: number,
  tolerance: number,
): MapEvent[] {
  return model.view.events.filter(
    (event) =>
      model.pinsById.has(event.locationId) &&
      event.start - tolerance <= at &&
      at <= event.end + tolerance,
  );
}

/** Scenes at pinned places within `tolerance` of `at`. */
export function scenesNear(
  model: MapModel,
  at: number,
  tolerance: number,
): MapScene[] {
  return model.view.scenes.filter(
    (scene) =>
      model.pinsById.has(scene.locationId) &&
      Math.abs(scene.at - at) <= tolerance,
  );
}

/** Every event and scene set at one place, in timeline order. */
export function storyAt(
  model: MapModel,
  locationId: string,
): (
  | { kind: "event"; at: number; event: MapEvent }
  | { kind: "scene"; at: number; scene: MapScene }
)[] {
  return [
    ...model.view.events
      .filter((event) => event.locationId === locationId)
      .map((event) => ({ kind: "event" as const, at: event.start, event })),
    ...model.view.scenes
      .filter((scene) => scene.locationId === locationId)
      .map((scene) => ({ kind: "scene" as const, at: scene.at, scene })),
  ].sort((a, b) => a.at - b.at);
}

/**
 * Where a point clicked on a route's line goes among its waypoints: after
 * the waypoint (or the from pin) that starts the segment nearest to it.
 * `line` is the route's whole line (see routeLine); distances are measured
 * in image pixels so a wide image doesn't skew them.
 */
export function waypointInsertIndex(
  line: readonly MapPoint[],
  point: MapPoint,
  size: { width: number; height: number },
): number {
  const px = (p: MapPoint) => ({ x: p.x * size.width, y: p.y * size.height });
  const target = px(point);
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index + 1 < line.length; index++) {
    const a = px(line[index]!);
    const b = px(line[index + 1]!);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const t =
      length === 0
        ? 0
        : Math.min(
            1,
            Math.max(
              0,
              ((target.x - a.x) * dx + (target.y - a.y) * dy) / length,
            ),
          );
    const distance = Math.hypot(
      target.x - (a.x + t * dx),
      target.y - (a.y + t * dy),
    );
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }
  return best;
}

/**
 * Journeys under way at `at`: they have left and not yet arrived. One whose
 * arrival isn't told is still under way at its end, the story cutoff.
 */
export function journeysUnderWay(model: MapModel, at: number): MapEvent[] {
  return model.view.events.filter(
    (event) =>
      event.fromLocationId !== null &&
      event.start <= at &&
      (at < event.end ||
        (at === event.end && model.untoldArrivals.has(event.id))),
  );
}

/**
 * The length of a line on this map in its distance unit, or null when the
 * map has no scale.
 */
export function mapLength(
  model: MapModel,
  points: readonly MapPoint[],
): number | null {
  const { distanceAcross } = model.view.map;
  return distanceAcross === null
    ? null
    : lineLength(points, model.view.map, distanceAcross);
}

/** The line of a journey between its two pins here, or null. */
export function journeyLine(
  model: MapModel,
  event: MapEvent,
): MapPoint[] | null {
  if (event.fromLocationId === null) return null;
  const from = model.pinsById.get(event.fromLocationId);
  const to = model.pinsById.get(event.locationId);
  if (!from || !to) return null;
  return travelLeg(
    from,
    to,
    model.routesByEnds,
    model.journeyRoutes.get(event.id) ?? null,
  ).points;
}

/**
 * The range with its end moved forward to the first whole step at or after
 * it. The slider only stops on steps from the start, so without this the
 * last moment, such as a journey arriving as the story ends, can't be
 * reached.
 */
export function endOnAStep(
  range: { start: number; end: number },
  step: number,
): { start: number; end: number } {
  const steps = Math.ceil(
    Number(((range.end - range.start) / step).toFixed(9)),
  );
  let end = range.start + steps * step;
  // Adding steps in floating point can land a hair short of the end.
  if (end < range.end) end += step;
  return { start: range.start, end };
}

/** A length for people: "12.5 leagues", to at most one decimal place. */
export function distanceLabel(length: number, unit: string | null): string {
  const rounded =
    length >= 100 ? Math.round(length) : Math.round(length * 10) / 10;
  return `${rounded.toLocaleString()} ${unit ?? ""}`.trim();
}

/** Where an entity is at a time, for the journey form. */
export type Whereabouts =
  | { kind: "nowhere" }
  | { kind: "at"; placeId: string }
  | { kind: "on the way"; toPlaceId: string }
  | { kind: "dead"; placeId: string };

export function whereaboutsAt(
  model: MapModel,
  entityId: string,
  at: number,
): Whereabouts {
  const visits = model.counted.get(entityId);
  const [position]: (MapPosition | undefined)[] = visits
    ? positionsAt(new Map([[entityId, visits]]), model.lives, at)
    : [];
  if (!position) return { kind: "nowhere" };
  if (position.dead) return { kind: "dead", placeId: position.locationId };
  if (position.journey) {
    return { kind: "on the way", toPlaceId: position.journey.toLocationId };
  }
  return { kind: "at", placeId: position.locationId };
}
