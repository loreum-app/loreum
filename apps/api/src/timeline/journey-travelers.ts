import { BadRequestException } from "@nestjs/common";
import {
  countVisits,
  departureAt,
  lifeForMap,
  whereaboutsAt,
  type MapLife,
} from "@loreum/references";
import type { MapVisitView } from "@loreum/types";
import type { Tx } from "../audit/record-snapshot";
import {
  entityStatusesInclude,
  statusPosition,
} from "../entities/entity-statuses";
import {
  eventVisits,
  sceneVisits,
  visitEventOrder,
  visitSceneOrder,
} from "../maps/visits";
import {
  type EventDates,
  eventExtent,
  sortChronologically,
  type TimelineMode,
} from "./era-calendar";

/** A journey event as written: where it leaves from, when, and who goes. */
export interface JourneyDeparture {
  id: string;
  projectId: string;
  /** The place it leaves from. */
  travelledFromId: string;
  dates: EventDates;
  /** The travelers to check; the journey's other travelers are left alone. */
  travelerIds: readonly string[];
}

/**
 * Checks travelers can go on a journey: none is a location, and each is at
 * the place the journey leaves from when it leaves, or has no place yet, and
 * is neither dead nor on another journey then. This is the rule the journey
 * form applies (departureAt), judged by the visits the workspace map shows,
 * leaving out the visits the journey's own event and its scenes make, so a
 * journey being edited doesn't count against itself. A refusal names who is
 * where. Run it inside the write's transaction, after the event is written.
 */
export async function assertJourneyTravelers(
  db: Tx,
  mode: TimelineMode,
  journey: JourneyDeparture,
): Promise<void> {
  const { travelerIds } = journey;
  if (travelerIds.length === 0) return;
  const place = await db.entity.findFirst({
    where: { id: { in: [...travelerIds] }, type: "LOCATION" },
    orderBy: { name: "asc" },
    select: { slug: true },
  });
  if (place) {
    throw new BadRequestException(
      `"${place.slug}" is a location; travelers are characters and other entities that move.`,
    );
  }
  const leaving = eventExtent(journey.dates, mode);
  // assertJourney has refused a journey without dates; a standard-calendar
  // date that can't be placed puts the journey nowhere on the map.
  if (!leaving) return;

  const { counted, lives } = await travelerVisits(db, mode, journey);
  const departure = departureAt(counted, lives, travelerIds, leaving.start);
  const fromId = journey.travelledFromId;
  const elsewhere =
    departure.fromLocationId !== null && departure.fromLocationId !== fromId
      ? departure.fromLocationId
      : null;
  if (departure.problems.length === 0 && elsewhere === null) return;

  const names = new Map(
    (
      await db.entity.findMany({
        where: {
          id: {
            in: [
              ...travelerIds,
              fromId,
              ...(elsewhere ? [elsewhere] : []),
              ...departure.problems.flatMap((problem) =>
                problem.kind === "on the way"
                  ? [problem.toLocationId]
                  : problem.kind === "apart"
                    ? [problem.locationId]
                    : [],
              ),
            ],
          },
        },
        select: { id: true, name: true },
      })
    ).map((entity) => [entity.id, entity.name]),
  );
  const name = (id: string) => names.get(id) ?? id;
  const are = (ids: readonly string[]) =>
    `${ids.map(name).join(", ")} ${ids.length === 1 ? "is" : "are"}`;
  const problems = departure.problems.map((problem) => {
    switch (problem.kind) {
      case "dead":
        return `${name(problem.entityId)} is dead by then.`;
      case "on the way":
        return `${name(problem.entityId)} is on the way to ${name(problem.toLocationId)}.`;
      case "apart":
        return `${are(problem.entityIds)} at ${name(problem.locationId)}.`;
    }
  });
  if (elsewhere !== null) {
    const placed = travelerIds.filter(
      (id) =>
        whereaboutsAt(counted, lives, id, leaving.start).kind !== "nowhere",
    );
    problems.push(`${are(placed)} at ${name(elsewhere)}.`);
  }
  throw new BadRequestException(
    `Everyone on a journey leaves from ${name(fromId)}. ${problems.join(" ")}`,
  );
}

/**
 * The travelers' visits and lives as the workspace map view counts them,
 * without the journey's own visits. Only events and scenes the travelers are
 * in are read; their visits keep the map view's order.
 */
async function travelerVisits(
  db: Tx,
  mode: TimelineMode,
  journey: JourneyDeparture,
): Promise<{
  counted: ReturnType<typeof countVisits>;
  lives: Map<string, MapLife>;
}> {
  const { projectId, travelerIds } = journey;
  const linked = { entityId: { in: [...travelerIds] } };
  const [eventRows, sceneRows, statusRows] = await Promise.all([
    db.timelineEvent.findMany({
      where: {
        projectId,
        id: { not: journey.id },
        locationId: { not: null },
        entities: { some: linked },
      },
      orderBy: visitEventOrder,
      select: {
        id: true,
        date: true,
        dateValue: true,
        endDate: true,
        endDateValue: true,
        sortOrder: true,
        locationId: true,
        travelledFromId: true,
        entities: {
          where: linked,
          orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
          select: { entityId: true },
        },
      },
    }),
    db.scene.findMany({
      where: {
        projectId,
        locationId: { not: null },
        timelineEventId: { not: null },
        NOT: { timelineEventId: journey.id },
        characters: { some: linked },
      },
      orderBy: visitSceneOrder,
      select: {
        id: true,
        locationId: true,
        timelineEvent: {
          select: {
            date: true,
            dateValue: true,
            endDate: true,
            endDateValue: true,
          },
        },
        characters: {
          where: linked,
          orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
          select: { entityId: true },
        },
      },
    }),
    db.entityStatus.findMany({
      where: { entityId: { in: [...travelerIds] } },
      orderBy: entityStatusesInclude.orderBy,
      include: entityStatusesInclude.include,
    }),
  ]);

  const visits: MapVisitView[] = [];
  for (const row of sortChronologically(eventRows, mode)) {
    const extent = eventExtent(row, mode);
    if (!extent || row.locationId === null) continue;
    visits.push(
      ...eventVisits(
        {
          id: row.id,
          locationId: row.locationId,
          travelledFromId: row.travelledFromId,
        },
        extent.start,
        extent.end,
        row.entities.map((link) => link.entityId),
      ),
    );
  }
  for (const row of sceneRows) {
    const extent = row.timelineEvent && eventExtent(row.timelineEvent, mode);
    if (!extent || row.locationId === null) continue;
    visits.push(
      ...sceneVisits(
        { id: row.id, locationId: row.locationId },
        extent.start,
        row.characters.map((link) => link.entityId),
      ),
    );
  }

  const lives = new Map<string, MapLife>(
    travelerIds.map((id) => [
      id,
      lifeForMap(
        statusRows.flatMap((status) => {
          if (status.entityId !== id) return [];
          const position = statusPosition(status, mode);
          return position === null ? [] : [{ status: status.status, position }];
        }),
      ),
    ]),
  );
  return { counted: countVisits(visits, lives), lives };
}
