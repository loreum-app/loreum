import type { EntityType } from "../entity-types";
import type { GalaxyCalendar, GalaxyEra } from "../galaxy";
import type { Significance } from "../timeline";

/** A location entity as maps refer to it. */
export interface MapPlace {
  id: string;
  name: string;
  slug: string;
}

/** A map in a world's list of maps. */
export interface MapSummary {
  id: string;
  slug: string;
  name: string;
  /** The uploaded image; null only for a map whose image was never set. */
  imageId: string | null;
  /** The image's size in pixels. */
  width: number;
  height: number;
  /** The place the map shows, such as the city on a city map. */
  location: MapPlace | null;
  pinCount: number;
}

/**
 * A location pinned on a map. x and y are fractions of the image's width and
 * height: 0 is the left or top edge, 1 the right or bottom edge.
 */
export interface MapPin {
  entityId: string;
  name: string;
  slug: string;
  x: number;
  y: number;
  /** Other maps that show this place, by name. */
  maps: { slug: string; name: string }[];
}

/** A point on a map image, as fractions of its width and height like a pin. */
export interface MapPoint {
  x: number;
  y: number;
}

/**
 * A route the author drew between two pinned locations. Travel paths between
 * the two places follow it, in either direction. The ends are the pins
 * themselves; `waypoints` are the points between them, in order from the
 * `fromEntityId` pin to the `toEntityId` pin.
 */
export interface MapRoute {
  id: string;
  fromEntityId: string;
  toEntityId: string;
  name: string | null;
  waypoints: MapPoint[];
}

/**
 * A visit: an entity at a location from a timeline position on, because it
 * took part in an event set there or appeared in a scene set there (see
 * map-positions in @loreum/references).
 */
export interface MapVisitView {
  entityId: string;
  locationId: string;
  at: number;
  source: { kind: "event" | "scene"; id: string };
}

/** A placeable timeline event set at a location. */
export interface MapEvent {
  id: string;
  name: string;
  start: number;
  end: number;
  significance: Significance;
  eraId: string | null;
  locationId: string;
  entityIds: string[];
}

/** A scene with a main location and a timeline event, placed at the event's start. */
export interface MapScene {
  id: string;
  title: string;
  at: number;
  locationId: string;
  work: { slug: string; title: string };
  entityIds: string[];
}

/** An entity that visits places on the timeline: a participant or cast member. */
export interface MapTraveler {
  id: string;
  slug: string;
  name: string;
  type: EntityType;
  /**
   * Its deaths, each until a return undid it (null for none), from its
   * status changes (see lifeForMap in @loreum/references).
   */
  deaths: { at: number; until: number | null }[];
}

/**
 * Everything a map shows. Positions are timeline positions: era years in
 * standard calendars, values in custom ones. Events, scenes, and visits are
 * at any location, pinned on this map or not, so a character who moves to a
 * place off the map leaves it.
 */
export interface MapView {
  map: MapSummary;
  calendar: GalaxyCalendar;
  /** The span the slider covers; null when nothing on the timeline has a position. */
  range: { start: number; end: number } | null;
  /** By sortOrder. */
  eras: GalaxyEra[];
  /** By name. */
  pins: MapPin[];
  /** Routes between pins, by the names of their ends. */
  routes: MapRoute[];
  /** In timeline order. */
  events: MapEvent[];
  /** In timeline order. */
  scenes: MapScene[];
  visits: MapVisitView[];
  /** By name. */
  travelers: MapTraveler[];
  /** Every location the view mentions, pinned or not, by name. */
  locations: MapPlace[];
}

export interface CreateMapRequest {
  name: string;
  imageId: string;
  /** Slug of the location entity the map shows. */
  locationSlug?: string;
}

export interface UpdateMapRequest {
  name?: string;
  imageId?: string;
  /** Slug of the location entity the map shows; null clears it. */
  locationSlug?: string | null;
}

/** Places a location on a map, or moves its pin. */
export interface PlacePinRequest {
  x: number;
  y: number;
}

/**
 * Draws a route between two pinned locations. Waypoints run from the
 * `fromSlug` pin to the `toSlug` pin.
 */
export interface CreateMapRouteRequest {
  fromSlug: string;
  toSlug: string;
  waypoints: MapPoint[];
  name?: string | null;
}

/**
 * Reshapes or renames a route. Waypoints run from the route's
 * `fromEntityId` pin to its `toEntityId` pin, as the map view gives them.
 */
export interface UpdateMapRouteRequest {
  waypoints?: MapPoint[];
  /** null clears the name. */
  name?: string | null;
}
