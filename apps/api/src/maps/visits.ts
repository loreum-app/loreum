import type { MapVisitView } from "@loreum/types";

/*
 * The visits events and scenes make (see map-positions in
 * @loreum/references). The map view and the journey departure check
 * (timeline/journey-travelers.ts) both build visits here, in the same order,
 * so the check judges a journey by the whereabouts the map shows: visits at
 * one position count in the order they are given, events first in timeline
 * order, then scenes.
 */

/** The order events are read in before sortChronologically. */
export const visitEventOrder = [
  { sortOrder: "asc" as const },
  { createdAt: "asc" as const },
  { id: "asc" as const },
];

/** The order scenes' visits follow the events' visits in. */
export const visitSceneOrder = [
  { chapterId: "asc" as const },
  { sequenceNumber: "asc" as const },
];

/**
 * The visits an event set at a location makes for each linked entity. A
 * journey (an event with a travelled-from place) makes a departure visit at
 * that place at its start, and an arrival visit at its destination at
 * `arrives` unless that is null (an arrival the story cutoff hides).
 */
export function eventVisits(
  event: { id: string; locationId: string; travelledFromId: string | null },
  start: number,
  arrives: number | null,
  entityIds: readonly string[],
): MapVisitView[] {
  const source = { kind: "event" as const, id: event.id };
  const fromLocationId = event.travelledFromId;
  return entityIds.flatMap((entityId): MapVisitView[] => {
    if (fromLocationId === null) {
      return [
        {
          entityId,
          locationId: event.locationId,
          at: start,
          source,
          journey: null,
        },
      ];
    }
    const departure: MapVisitView = {
      entityId,
      locationId: fromLocationId,
      at: start,
      source,
      journey: { toLocationId: event.locationId, arrives },
    };
    if (arrives === null) return [departure];
    return [
      departure,
      {
        entityId,
        locationId: event.locationId,
        at: arrives,
        source,
        journey: null,
      },
    ];
  });
}

/** The visits a scene with a main location makes for its cast, at its event's start. */
export function sceneVisits(
  scene: { id: string; locationId: string },
  at: number,
  entityIds: readonly string[],
): MapVisitView[] {
  return entityIds.map((entityId) => ({
    entityId,
    locationId: scene.locationId,
    at,
    source: { kind: "scene" as const, id: scene.id },
    journey: null,
  }));
}
