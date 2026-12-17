/**
 * Where entities are at a point in the story, for maps. Positions are
 * timeline positions: era years in standard calendars, values in custom ones.
 *
 * A visit puts an entity at a location at a position: a participant of an
 * event that has a location, or a cast member of a scene that has a main
 * location and a timeline event. An entity is where its latest visit at or
 * before a position put it. Visits after a death, until a return, are not
 * counted, so a character who died at a place stays there.
 *
 * A journey is an event with a travelled-from place. Its participants make a
 * departure visit at that place at the event's start, carrying the
 * destination and arrival, and an arrival visit at the destination at its
 * end. Between the two the entity is on the way (see positionsAt). The
 * public map doesn't tell when a journey arrives after the story cutoff: its
 * departure visit has a null arrival and no arrival visit follows it.
 */

import { lifeLabelKind } from "./entity-life";

export interface MapVisit {
  entityId: string;
  locationId: string;
  at: number;
  /** The event or scene that put the entity there. */
  source: { kind: "event" | "scene"; id: string };
  /**
   * Set on a journey's departure visit: where the journey goes and when it
   * arrives there, or null when the arrival is after the story cutoff and
   * isn't told. `source` is the journey's event.
   */
  journey?: { toLocationId: string; arrives: number | null } | null;
}

/** An entity part way through a journey (see positionsAt). */
export interface MapJourneyProgress {
  /** The journey's event. */
  eventId: string;
  toLocationId: string;
  /** The share of the journey's time that has passed, from 0 to 1. */
  progress: number;
}

/** The deaths of an entity, each until a return undid it (null for none). */
export interface MapLife {
  deaths: readonly { at: number; until: number | null }[];
}

export interface MapPosition {
  entityId: string;
  locationId: string;
  /** The position of the visit that put the entity there. */
  since: number;
  source: MapVisit["source"];
  /** The entity is dead at the position asked about. */
  dead: boolean;
  /**
   * Set while the entity is on the way from `locationId` on a journey. A
   * traveler who died on the way stays at the progress it had then.
   */
  journey: MapJourneyProgress | null;
}

/** Visits that count for each entity, in timeline order. */
export type CountedVisits = ReadonlyMap<string, readonly MapVisit[]>;

/**
 * An entity's deaths from its status changes (see lifeLabelKind), given with
 * their timeline positions. Unlike an age, which needs a known start, a
 * death counts here even when no birth or founding is recorded: an entity is
 * taken to be alive until its first life-end change. A later life-start
 * change is a return. At one position a start counts before an end.
 */
export function lifeForMap(
  statuses: readonly { status: string; position: number }[],
): MapLife {
  const placed = statuses
    .map((change) => ({
      at: change.position,
      kind: lifeLabelKind(change.status),
    }))
    .filter((change) => change.kind !== null)
    .sort(
      (a, b) =>
        a.at - b.at || Number(a.kind === "end") - Number(b.kind === "end"),
    );
  const deaths: { at: number; until: number | null }[] = [];
  let alive = true;
  for (const change of placed) {
    if (change.kind === "end" && alive) {
      alive = false;
      deaths.push({ at: change.at, until: null });
    } else if (change.kind === "start" && !alive) {
      alive = true;
      deaths[deaths.length - 1]!.until = change.at;
    }
  }
  return { deaths };
}

/** The death in force at `at`, if any. */
function deathAt(
  life: MapLife | undefined,
  at: number,
): MapLife["deaths"][number] | undefined {
  return life?.deaths.find(
    (death) => death.at <= at && (death.until === null || at < death.until),
  );
}

/** A visit strictly after a death and before the return that undid it. */
function afterDeath(life: MapLife | undefined, at: number): boolean {
  return (
    life?.deaths.some(
      (death) => death.at < at && (death.until === null || at < death.until),
    ) ?? false
  );
}

/**
 * Groups visits by entity in timeline order, leaving out those made after a
 * death. Visits at one position keep the order they were given in.
 */
export function countVisits(
  visits: readonly MapVisit[],
  lives: ReadonlyMap<string, MapLife>,
): CountedVisits {
  const byEntity = new Map<string, MapVisit[]>();
  for (const visit of visits) {
    if (afterDeath(lives.get(visit.entityId), visit.at)) continue;
    const list = byEntity.get(visit.entityId);
    if (list) list.push(visit);
    else byEntity.set(visit.entityId, [visit]);
  }
  for (const list of byEntity.values()) list.sort((a, b) => a.at - b.at);
  return byEntity;
}

/** Index of the last visit at or before `at`, or -1 when there is none. */
function lastVisitIndex(list: readonly MapVisit[], at: number): number {
  let low = 0;
  let high = list.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (list[middle]!.at <= at) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/** Where a traveler is drawn on a journey whose arrival isn't told. */
const UNTOLD_ARRIVAL_PROGRESS = 0.5;

/**
 * Where a journey's departure visit has the entity at `at`: part way along,
 * or null once it has arrived. `until` stops the clock, for a death. A
 * journey whose arrival isn't told never arrives, and its traveler is drawn
 * halfway along, since how far it has gone would hint at when it arrives.
 */
function journeyProgress(
  visit: MapVisit,
  at: number,
  until: number | null,
): MapJourneyProgress | null {
  const journey = visit.journey;
  if (!journey) return null;
  const { toLocationId, arrives } = journey;
  if (arrives === null) {
    return {
      eventId: visit.source.id,
      toLocationId,
      progress: UNTOLD_ARRIVAL_PROGRESS,
    };
  }
  const clock = until === null ? at : Math.min(at, until);
  if (clock >= arrives || arrives <= visit.at) return null;
  return {
    eventId: visit.source.id,
    toLocationId,
    progress: Math.max(0, (clock - visit.at) / (arrives - visit.at)),
  };
}

/**
 * Where each entity with a visit at or before `at` is then, in the order of
 * `counted`. Entities with no visit yet are left out. When the latest visit
 * is a journey's departure and the journey hasn't arrived, the entity is on
 * the way; any visit recorded after the departure ends the journey early.
 */
export function positionsAt(
  counted: CountedVisits,
  lives: ReadonlyMap<string, MapLife>,
  at: number,
): MapPosition[] {
  const positions: MapPosition[] = [];
  for (const [entityId, list] of counted) {
    const index = lastVisitIndex(list, at);
    if (index < 0) continue;
    const visit = list[index]!;
    const death = deathAt(lives.get(entityId), at);
    positions.push({
      entityId,
      locationId: visit.locationId,
      since: visit.at,
      source: visit.source,
      dead: death !== undefined,
      journey: journeyProgress(visit, at, death?.at ?? null),
    });
  }
  return positions;
}

/** Where one entity is at a position (see positionsAt). */
export type Whereabouts =
  | { kind: "nowhere" }
  | { kind: "at"; locationId: string }
  | { kind: "on the way"; toLocationId: string }
  | { kind: "dead"; locationId: string };

export function whereaboutsAt(
  counted: CountedVisits,
  lives: ReadonlyMap<string, MapLife>,
  entityId: string,
  at: number,
): Whereabouts {
  const visits = counted.get(entityId);
  const [position] = visits
    ? positionsAt(new Map([[entityId, visits]]), lives, at)
    : [];
  if (!position) return { kind: "nowhere" };
  if (position.dead) return { kind: "dead", locationId: position.locationId };
  if (position.journey) {
    return { kind: "on the way", toLocationId: position.journey.toLocationId };
  }
  return { kind: "at", locationId: position.locationId };
}

/** Why a party can't set out together (see departureAt). */
export type DepartureProblem =
  | { kind: "dead"; entityId: string }
  | { kind: "on the way"; entityId: string; toLocationId: string }
  /** Travelers at one of several places the party is spread over. */
  | { kind: "apart"; entityIds: string[]; locationId: string };

export interface Departure {
  /** The one place every placed traveler is at; null when there is none. */
  fromLocationId: string | null;
  problems: DepartureProblem[];
}

/**
 * Where a party is when it leaves on a journey at `at`. Travelers with no
 * place yet join the others, since the journey gives them their first.
 * Everyone else must be at one place: a traveler who is dead or on the way
 * somewhere stops the journey, and so does a party spread over several
 * places. The journey form and the API both apply this rule.
 */
export function departureAt(
  counted: CountedVisits,
  lives: ReadonlyMap<string, MapLife>,
  entityIds: readonly string[],
  at: number,
): Departure {
  const byLocation = new Map<string, string[]>();
  const problems: DepartureProblem[] = [];
  for (const entityId of entityIds) {
    const where = whereaboutsAt(counted, lives, entityId, at);
    if (where.kind === "dead") {
      problems.push({ kind: "dead", entityId });
    } else if (where.kind === "on the way") {
      problems.push({
        kind: "on the way",
        entityId,
        toLocationId: where.toLocationId,
      });
    } else if (where.kind === "at") {
      const here = byLocation.get(where.locationId);
      if (here) here.push(entityId);
      else byLocation.set(where.locationId, [entityId]);
    }
  }
  if (byLocation.size > 1) {
    for (const [locationId, ids] of byLocation) {
      problems.push({ kind: "apart", entityIds: ids, locationId });
    }
  }
  const [only] = byLocation.keys();
  return {
    fromLocationId:
      problems.length === 0 && byLocation.size === 1 ? only! : null,
    problems,
  };
}

/**
 * The places an entity went, in order, up to and including `until`: its
 * counted visits, with consecutive visits to one location merged into the
 * first of them.
 */
export function travelPath(
  visits: readonly MapVisit[],
  until: number,
): MapVisit[] {
  const path: MapVisit[] = [];
  for (const visit of visits) {
    if (visit.at > until) break;
    if (path.at(-1)?.locationId === visit.locationId) continue;
    path.push(visit);
  }
  return path;
}

/** The most waypoints a route on a map can have. */
export const MAX_ROUTE_WAYPOINTS = 500;

/** A point on a map image, as fractions of its width and height. */
export interface MapPointLike {
  x: number;
  y: number;
}

/**
 * A route drawn between two pinned places. Its waypoints run from the
 * `fromEntityId` pin to the `toEntityId` pin, ends not included. A road has
 * no `eventId`; a journey's route has its event's id.
 */
export interface MapRouteShape {
  id: string;
  fromEntityId: string;
  toEntityId: string;
  waypoints: readonly MapPointLike[];
  eventId?: string | null;
}

/** Roads by their pair of ends, whichever way they were drawn. */
export type RoutesByEnds<R extends MapRouteShape = MapRouteShape> = ReadonlyMap<
  string,
  R
>;

function endsKey(a: string, b: string): string {
  return a < b ? `${a}\n${b}` : `${b}\n${a}`;
}

/** The roads among `routes` by their ends; journeys' routes are left out. */
export function routesByEnds<R extends MapRouteShape>(
  routes: readonly R[],
): RoutesByEnds<R> {
  return new Map(
    routes
      .filter((route) => !route.eventId)
      .map((route) => [endsKey(route.fromEntityId, route.toEntityId), route]),
  );
}

/** Journeys' routes by their event's id. */
export function journeyRoutesByEvent<R extends MapRouteShape>(
  routes: readonly R[],
): ReadonlyMap<string, R> {
  const byEvent = new Map<string, R>();
  for (const route of routes) {
    if (route.eventId) byEvent.set(route.eventId, route);
  }
  return byEvent;
}

/** A leg of a travel path between two pinned places, as drawn on the map. */
export interface TravelLeg<R extends MapRouteShape = MapRouteShape> {
  /** From the departure pin to the arrival pin, both included. */
  points: MapPointLike[];
  /** The route the leg follows, or null for a straight line. */
  route: R | null;
}

/**
 * The line a traveler takes from one pinned place to another: along the
 * journey's own route when the leg is a journey with a route joining these
 * two places, else along the road between them, reversed when traveling
 * from the route's `to` end, and otherwise straight.
 */
export function travelLeg<R extends MapRouteShape>(
  from: MapPointLike & { entityId: string },
  to: MapPointLike & { entityId: string },
  routes: RoutesByEnds<R>,
  journeyRoute: R | null = null,
): TravelLeg<R> {
  const start = { x: from.x, y: from.y };
  const end = { x: to.x, y: to.y };
  const joins = (route: R) =>
    endsKey(route.fromEntityId, route.toEntityId) ===
    endsKey(from.entityId, to.entityId);
  const route =
    (journeyRoute && joins(journeyRoute) ? journeyRoute : null) ??
    routes.get(endsKey(from.entityId, to.entityId)) ??
    null;
  if (!route) return { points: [start, end], route: null };
  const between = route.waypoints.map((point) => ({ x: point.x, y: point.y }));
  if (route.fromEntityId !== from.entityId) between.reverse();
  return { points: [start, ...between, end], route };
}

/** A map image's size in pixels, which sets the shape of its fractions. */
export interface MapImageSize {
  width: number;
  height: number;
}

/**
 * The length of a line on a map image in the map's distance unit, given
 * `distanceAcross`, the distance across the image's full width. Points are
 * fractions of the image, so the height counts in proportion to the width.
 */
export function lineLength(
  points: readonly MapPointLike[],
  size: MapImageSize,
  distanceAcross: number,
): number {
  return imageLength(points, size) * (distanceAcross / size.width);
}

/** The length of a line in image pixels. */
function imageLength(
  points: readonly MapPointLike[],
  size: MapImageSize,
): number {
  let total = 0;
  for (let index = 1; index < points.length; index++) {
    total += segmentLength(points[index - 1]!, points[index]!, size);
  }
  return total;
}

function segmentLength(
  a: MapPointLike,
  b: MapPointLike,
  size: MapImageSize,
): number {
  return Math.hypot((b.x - a.x) * size.width, (b.y - a.y) * size.height);
}

/**
 * The distance across a map image's full width that makes the line from
 * `a` to `b` measure `length`; null when the two points are the same.
 */
export function distanceAcrossFor(
  a: MapPointLike,
  b: MapPointLike,
  length: number,
  size: MapImageSize,
): number | null {
  const pixels = segmentLength(a, b, size);
  return pixels === 0 ? null : (length * size.width) / pixels;
}

/**
 * The point `fraction` of the way along a line, measured by length on the
 * image (0 is the first point, 1 the last).
 */
export function pointAlong(
  points: readonly MapPointLike[],
  fraction: number,
  size: MapImageSize,
): MapPointLike {
  const first = points[0];
  if (!first) throw new Error("pointAlong needs at least one point");
  const total = imageLength(points, size);
  let left = Math.min(1, Math.max(0, fraction)) * total;
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const length = segmentLength(a, b, size);
    if (left <= length && length > 0) {
      const t = left / length;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    left -= length;
  }
  const last = points[points.length - 1]!;
  return { x: last.x, y: last.y };
}
