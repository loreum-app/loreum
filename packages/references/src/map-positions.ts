/**
 * Where entities are at a point in the story, for maps. Positions are
 * timeline positions: era years in standard calendars, values in custom ones.
 *
 * A visit puts an entity at a location at a position: a participant of an
 * event that has a location, or a cast member of a scene that has a main
 * location and a timeline event. An entity is where its latest visit at or
 * before a position put it. Visits after a death, until a return, are not
 * counted, so a character who died at a place stays there.
 */

import { lifeLabelKind } from "./entity-life";

export interface MapVisit {
  entityId: string;
  locationId: string;
  at: number;
  /** The event or scene that put the entity there. */
  source: { kind: "event" | "scene"; id: string };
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

function deadAt(life: MapLife | undefined, at: number): boolean {
  return (
    life?.deaths.some(
      (death) => death.at <= at && (death.until === null || at < death.until),
    ) ?? false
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

/**
 * Where each entity with a visit at or before `at` is then, in the order of
 * `counted`. Entities with no visit yet are left out.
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
    positions.push({
      entityId,
      locationId: visit.locationId,
      since: visit.at,
      source: visit.source,
      dead: deadAt(lives.get(entityId), at),
    });
  }
  return positions;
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
 * `fromEntityId` pin to the `toEntityId` pin, ends not included.
 */
export interface MapRouteShape {
  id: string;
  fromEntityId: string;
  toEntityId: string;
  waypoints: readonly MapPointLike[];
}

/** Routes by their pair of ends, whichever way they were drawn. */
export type RoutesByEnds<R extends MapRouteShape = MapRouteShape> = ReadonlyMap<
  string,
  R
>;

function endsKey(a: string, b: string): string {
  return a < b ? `${a}\n${b}` : `${b}\n${a}`;
}

export function routesByEnds<R extends MapRouteShape>(
  routes: readonly R[],
): RoutesByEnds<R> {
  return new Map(
    routes.map((route) => [
      endsKey(route.fromEntityId, route.toEntityId),
      route,
    ]),
  );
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
 * route between them when the author drew one, reversed when traveling
 * from the route's `to` end, and otherwise straight.
 */
export function travelLeg<R extends MapRouteShape>(
  from: MapPointLike & { entityId: string },
  to: MapPointLike & { entityId: string },
  routes: RoutesByEnds<R>,
): TravelLeg<R> {
  const start = { x: from.x, y: from.y };
  const end = { x: to.x, y: to.y };
  const route = routes.get(endsKey(from.entityId, to.entityId)) ?? null;
  if (!route) return { points: [start, end], route: null };
  const between = route.waypoints.map((point) => ({ x: point.x, y: point.y }));
  if (route.fromEntityId !== from.entityId) between.reverse();
  return { points: [start, ...between, end], route };
}
