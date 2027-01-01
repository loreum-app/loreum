import type {
  MapPoint,
  MapRegion,
  MapRegionShape,
  RelationshipBound,
} from "@loreum/types";

const corner = (x: number, y: number): MapPoint => ({ x, y });

/** The corners Aldermark and The Reach share, top and bottom. */
export const SHARED_TOP = corner(0.3, 0.2);
export const SHARED_BOTTOM = corner(0.3, 0.6);

/** A square at the left of the map. */
export const ALDERMARK_CORNERS = [
  corner(0.1, 0.2),
  SHARED_TOP,
  SHARED_BOTTOM,
  corner(0.1, 0.6),
];
/** The square to its right, with the same side between them. */
export const REACH_CORNERS = [
  SHARED_TOP,
  corner(0.5, 0.2),
  corner(0.5, 0.6),
  SHARED_BOTTOM,
];

export const atEvent = (id: string, name: string): RelationshipBound => ({
  eventId: id,
  eventName: name,
  eventDate: null,
  eventDateWritten: null,
  date: null,
  dateValue: null,
  dateWritten: null,
  needsEvent: false,
});

export const onDate = (value: number): RelationshipBound => ({
  eventId: null,
  eventName: null,
  eventDate: null,
  eventDateWritten: null,
  date: String(value),
  dateValue: value,
  dateWritten: null,
  needsEvent: false,
});

export const shape = (
  id: string,
  points: readonly MapPoint[],
  start: RelationshipBound | null = null,
  at: number | null = null,
): MapRegionShape => ({ id, points: [...points], start, at });

export function region(
  id: string,
  name: string,
  shapes: MapRegionShape[],
  fields: Partial<MapRegion> = {},
): MapRegion {
  return {
    id,
    name,
    color: "orange",
    layerId: null,
    entity: null,
    shapes,
    ...fields,
  };
}
