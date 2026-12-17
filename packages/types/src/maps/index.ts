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
  /**
   * The distance across the image's full width in `distanceUnit`, which
   * gives lengths on the map; null for a map without a scale. Set together.
   */
  distanceAcross: number | null;
  /** Free text such as "miles", "km", or "leagues". */
  distanceUnit: string | null;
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
  /** The place is a waypoint, drawn as a small dot. */
  waypoint: boolean;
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
 *
 * A road has no `eventId`, and a pair of places has at most one. A
 * journey's route has its event's id and is followed only by that journey.
 */
export interface MapRoute {
  id: string;
  fromEntityId: string;
  toEntityId: string;
  name: string | null;
  waypoints: MapPoint[];
  eventId: string | null;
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
  /**
   * Set on a journey's departure visit: where and when it arrives. The
   * public map sends a null arrival for a journey that arrives after the
   * story cutoff.
   */
  journey: { toLocationId: string; arrives: number | null } | null;
}

/** A placeable timeline event set at a location. */
export interface MapEvent {
  id: string;
  name: string;
  start: number;
  end: number;
  significance: Significance;
  eraId: string | null;
  /** Where the event is set; for a journey, where it arrives. */
  locationId: string;
  /** For a journey, the place it leaves from at `start`; otherwise null. */
  fromLocationId: string | null;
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
  /** Sets the scale with distanceUnit; null clears both. */
  distanceAcross?: number | null;
  distanceUnit?: string | null;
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

/**
 * Records a journey on a map as one history entry: the new destination and
 * its pin if there is one, the journey's timeline event, and its route.
 * Dates follow the world's calendar like a timeline event's: `date` and
 * `endDate` are ISO dates in a standard calendar, `dateValue` and
 * `endDateValue` values in a custom one.
 */
export interface RecordJourneyRequest {
  /** Slugs of the travelers; any entity but a location. */
  travelerSlugs: string[];
  /** A location pinned on the map. */
  fromSlug: string;
  /**
   * Where the journey arrives: a location pinned on the map; an existing
   * location without a pin here, pinned at `pin`; or a new place.
   */
  to:
    | { slug: string; pin?: MapPoint }
    | {
        newPlace: {
          name: string;
          x: number;
          y: number;
          /** Make the new place a waypoint (see Location.waypoint). */
          waypoint: boolean;
        };
      };
  /** The way between the two pins, in order from the from pin. */
  waypoints: MapPoint[];
  /** The journey's event name; "Journey to <place>" when left out. */
  name?: string;
  /**
   * Also creates an event for the arrival, in the same history entry: set at
   * the destination, at the arrival date, with the travelers as participants.
   * Its name defaults to "Arrival at <place>".
   */
  arrivalEvent?: { name?: string };
  /**
   * When it leaves: an ISO date in a standard calendar, the date's label in
   * a custom one (as for a timeline event).
   */
  date: string;
  /** When it arrives, in a standard calendar. */
  endDate?: string;
  dateValue?: number;
  endDateValue?: number;
}

export interface RecordJourneyResponse {
  /** The journey's timeline event. */
  eventId: string;
  /** The destination, new or existing. */
  toSlug: string;
  routeId: string;
  /** The arrival event, when the request asked for one. */
  arrivalEventId: string | null;
}
