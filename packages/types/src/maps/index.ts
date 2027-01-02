import type { ExpectsValues } from "../api/types";
import type { EntityType } from "../entity-types";
import type { EntityNameBoundInput } from "../entities/request";
import type { RelationshipBound } from "../relationships/types";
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
  /** The layer the pin is on; null for the map's base layer. */
  layerId: string | null;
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
  /** The layer the route is on; null for the map's base layer. */
  layerId: string | null;
}

/** The most layers one map can have, besides its base layer. */
export const MAX_MAP_LAYERS = 50;
export const MAX_MAP_LAYER_NAME_LENGTH = 100;

/**
 * A named group of a map's pins, routes, and regions that a reader can show
 * or hide. What has a null `layerId` is on the map's base layer, which isn't
 * listed and can't be hidden or made secret.
 */
export interface MapLayer {
  id: string;
  /** Unique on its map, ignoring case. */
  name: string;
  /** Whether it is shown when a reader first opens the map. */
  shownAtFirst: boolean;
  /**
   * Players and the public receive neither a secret layer nor what is on it.
   * Only authors get this field.
   */
  secret?: boolean;
}

/** The most regions one map can have. */
export const MAX_MAP_REGIONS = 200;
export const MAX_MAP_REGION_NAME_LENGTH = 100;
export const MIN_REGION_POINTS = 3;
/** The most corners one shape can have. */
export const MAX_REGION_POINTS = 500;
/** The most shapes one region can have over time. */
export const MAX_REGION_SHAPES = 30;
/** The most corners the shapes of one map's regions can have together. */
export const MAX_MAP_REGION_POINTS = 30_000;

/** The colors a region can have; the app chooses how each one looks. */
export const MAP_REGION_COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
  "brown",
  "gray",
] as const;

export type MapRegionColor = (typeof MAP_REGION_COLORS)[number];

/**
 * A region's borders from one point in the story on. A shape holds until the
 * region's next one.
 */
export interface MapRegionShape {
  id: string;
  /**
   * The corners in order; the last joins the first. Saved and returned
   * exactly as sent, so regions can share corners. Empty when the region is
   * off the map while the shape holds.
   */
  points: MapPoint[];
  /**
   * An event, or a date; null for the shape that applies from the start of
   * the timeline. `needsEvent` is set when its event was deleted: the shape
   * then keeps the event's date.
   */
  start: RelationshipBound | null;
  /**
   * Where `start` is on the map's time axis. Null when `start` is null, and
   * for a start the timeline can't place, such as an event that lost its
   * date. Only authors get a shape that can't be placed; it is never drawn.
   */
  at: number | null;
}

/** An area drawn on a map, such as a kingdom's borders. */
export interface MapRegion {
  id: string;
  name: string;
  /**
   * In timeline order: the one from the start of the timeline first, and
   * those that can't be placed last. When two start at one moment, because an
   * event moved, the later in the list applies.
   */
  shapes: MapRegionShape[];
  /**
   * Changes whenever the stored shapes do. Send it with a save (see
   * MapRegionInput). Only authors get it.
   */
  shapesVersion?: string;
  color: MapRegionColor;
  /** The layer the region is on; null for the map's base layer. */
  layerId: string | null;
  /** The place or organization the region belongs to. */
  entity: {
    id: string;
    name: string;
    slug: string;
    type: Extract<EntityType, "LOCATION" | "ORGANIZATION">;
  } | null;
}

/** What is drawn on a map, as the map view gives it. */
export interface MapContents {
  layers: MapLayer[];
  pins: MapPin[];
  routes: MapRoute[];
  regions: MapRegion[];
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
  /** See GalaxyEvent.startWritten. */
  startWritten?: string;
  endWritten?: string;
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
  /** The start of its event as written; see GalaxyEvent.startWritten. */
  atWritten?: string;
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
  /** In the order the author gave them, without the base layer. */
  layers: MapLayer[];
  /** By name. */
  pins: MapPin[];
  /** Routes between pins, by the names of their ends. */
  routes: MapRoute[];
  /** By name. */
  regions: MapRegion[];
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

export interface UpdateMapRequest extends ExpectsValues {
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
  /**
   * The layer to put the pin on; null for the base layer. Left out, a new pin
   * goes on the base layer and an existing one stays where it is.
   */
  layerId?: string | null;
}

/** Adds a layer after the map's other layers. */
export interface CreateMapLayerRequest {
  name: string;
  /** Defaults to true. */
  shownAtFirst?: boolean;
  /** Defaults to false; see Project.secretMapLayersEnabled. */
  secret?: boolean;
}

export interface UpdateMapLayerRequest {
  name?: string;
  shownAtFirst?: boolean;
  secret?: boolean;
}

/** Orders a map's layers. */
export interface ReorderMapLayersRequest {
  /** The ids of all the map's layers, in their new order. */
  layerIds: string[];
}

/** One shape of a region in a save. */
export interface MapRegionShapeInput {
  /** A stored shape of the region, to keep or change. Left out for a new one. */
  id?: string;
  /**
   * No corners for a region that is off the map from then on, or 3 to
   * MAX_REGION_POINTS. Left out, a stored shape keeps its corners.
   */
  points?: MapPoint[];
  /**
   * Null for the start of the timeline. Left out, a stored shape keeps its
   * start and a new one applies from the start of the timeline.
   */
  start?: EntityNameBoundInput | null;
}

/** One region to draw or change. */
export interface MapRegionInput {
  /**
   * The region to change; fields left out keep their value. Without it, a new
   * region is drawn, which needs `name`, `color`, and `shapes`.
   */
  id?: string;
  name?: string;
  color?: MapRegionColor;
  /** null for the base layer. */
  layerId?: string | null;
  /** Slug of the place or organization it belongs to; null clears it. */
  entitySlug?: string | null;
  /** All the region's shapes; a stored one that is left out is removed. */
  shapes?: MapRegionShapeInput[];
  /**
   * The region's shapesVersion when `shapes` was made. The save answers 409
   * when the stored shapes have changed since. Left out, `shapes` replaces
   * them whatever they are.
   */
  shapesVersion?: string;
}

/**
 * Draws and changes regions of one map, all or nothing, as one history entry.
 * Regions of the map that aren't listed stay as they are.
 */
export interface SaveMapRegionsRequest {
  regions: MapRegionInput[];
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
  /** The layer to draw the route on; the base layer when null or left out. */
  layerId?: string | null;
}

/**
 * Reshapes or renames a route. Waypoints run from the route's
 * `fromEntityId` pin to its `toEntityId` pin, as the map view gives them.
 */
export interface UpdateMapRouteRequest {
  waypoints?: MapPoint[];
  /** null clears the name. */
  name?: string | null;
  /** null moves the route to the base layer. */
  layerId?: string | null;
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
   * The layer for the route and the destination's new pin; the base layer
   * when null or left out.
   */
  layerId?: string | null;
  /**
   * When it leaves: an ISO date in a standard calendar, the date's label in
   * a custom one (as for a timeline event).
   */
  date?: string;
  /** When it arrives, in a standard calendar. */
  endDate?: string;
  dateValue?: number;
  /** When it leaves, as written (see CreateTimelineEventRequest). */
  dateWritten?: string | null;
  endDateValue?: number;
  endDateWritten?: string | null;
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
