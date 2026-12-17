import { Injectable, NotFoundException } from "@nestjs/common";
import { lifeForMap } from "@loreum/references";
import type {
  MapEvent,
  MapPlace,
  MapScene,
  MapTraveler,
  MapView,
  MapVisitView,
  Significance,
} from "@loreum/types";
import type { Project } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import {
  entityStatusesInclude,
  publicEntityStatusesInclude,
  statusPosition,
} from "../entities/entity-statuses";
import { hides, loadStoryCutoff } from "../projects/story-cutoff";
import { storedMapRange } from "../projects/projects.service";
import {
  eventExtent,
  sortChronologically,
  timelineMode,
  zeroSide,
} from "../timeline/era-calendar";
import { mapRangeUpTo } from "../galaxy/galaxy.service";
import { mapSummary, mapSummarySelect, pinsOf, routesOf } from "./maps.service";

/**
 * Who reads the view. The workspace and MCP see everything; the public wiki
 * leaves out what the story cutoff hides and secret status changes, so a
 * secret death doesn't stop a character there.
 */
export type MapAudience = "workspace" | "public";

const SIGNIFICANCES: readonly Significance[] = [
  "minor",
  "moderate",
  "major",
  "critical",
];

function significanceOf(eventId: string, stored: string): Significance {
  const found = SIGNIFICANCES.find((value) => value === stored);
  if (!found) {
    throw new Error(
      `Timeline event ${eventId} has an unknown significance "${stored}"`,
    );
  }
  return found;
}

/** The smallest span holding every position, widened by 1 each way when it is a point. */
function rangeOf(positions: readonly number[]): MapView["range"] {
  const [first, ...rest] = positions;
  if (first === undefined) return null;
  let start = first;
  let end = first;
  for (const position of rest) {
    if (position < start) start = position;
    if (position > end) end = position;
  }
  return start === end ? { start: start - 1, end: end + 1 } : { start, end };
}

const placeSelect = { id: true, name: true, slug: true } as const;

/**
 * Builds what a map shows: its pins, the events and scenes set at locations,
 * the visits they make (see map-positions in @loreum/references), the
 * entities that make them with their lives, and the timeline around them.
 * Clients compute positions at a time from the visits, so moving the time
 * slider needs no further reads.
 */
@Injectable()
export class MapViewService {
  constructor(private prisma: PrismaService) {}

  /** The maps the public wiki lists: those of a place the cutoff doesn't hide. */
  async publicMaps(project: Project) {
    const cutoff = await loadStoryCutoff(this.prisma, project.id);
    const rows = await this.prisma.map.findMany({
      where: { projectId: project.id },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: mapSummarySelect,
    });
    return rows
      .filter((row) => !hides(cutoff, "entities", row.location?.id))
      .map(mapSummary);
  }

  async build(
    project: Project,
    mapSlug: string,
    audience: MapAudience,
  ): Promise<MapView> {
    const isPublic = audience === "public";
    const projectId = project.id;
    const mode = timelineMode(project.timelineMode);
    const cutoff = isPublic
      ? await loadStoryCutoff(this.prisma, projectId)
      : null;

    const map = await this.prisma.map.findUnique({
      where: { projectId_slug: { projectId, slug: mapSlug } },
      select: mapSummarySelect,
    });
    // A map of a place the cutoff hides isn't published yet.
    if (!map || hides(cutoff, "entities", map.location?.id)) {
      throw new NotFoundException("Map not found");
    }

    // One snapshot, so a visit never names an event or scene the view lacks.
    const [pins, routes, eventRows, sceneRows, eraRows] =
      await this.prisma.$transaction(
        async (tx) =>
          Promise.all([
            pinsOf(tx, map.id),
            routesOf(tx, map.id),
            tx.timelineEvent.findMany({
              where: { projectId, locationId: { not: null } },
              orderBy: [
                { sortOrder: "asc" },
                { createdAt: "asc" },
                { id: "asc" },
              ],
              select: {
                id: true,
                name: true,
                date: true,
                dateValue: true,
                endDate: true,
                endDateValue: true,
                sortOrder: true,
                significance: true,
                eraId: true,
                locationId: true,
                travelledFromId: true,
                entities: {
                  where: { entity: { type: { not: "LOCATION" } } },
                  orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
                  select: { entityId: true },
                },
              },
            }),
            tx.scene.findMany({
              where: {
                projectId,
                locationId: { not: null },
                timelineEventId: { not: null },
              },
              orderBy: [{ chapterId: "asc" }, { sequenceNumber: "asc" }],
              select: {
                id: true,
                title: true,
                locationId: true,
                timelineEvent: {
                  select: {
                    id: true,
                    date: true,
                    dateValue: true,
                    endDate: true,
                    endDateValue: true,
                  },
                },
                chapter: {
                  select: { work: { select: { slug: true, title: true } } },
                },
                characters: {
                  where: { entity: { type: { not: "LOCATION" } } },
                  orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
                  select: { entityId: true },
                },
              },
            }),
            tx.era.findMany({
              where: { projectId },
              orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
              select: {
                id: true,
                slug: true,
                name: true,
                color: true,
                startDate: true,
                endDate: true,
              },
            }),
          ]),
        { isolationLevel: "RepeatableRead" },
      );

    const shownEntity = (id: string | null | undefined): id is string =>
      typeof id === "string" && !hides(cutoff, "entities", id);

    const visits: MapVisitView[] = [];
    const events: MapEvent[] = sortChronologically(
      eventRows.filter((row) => !hides(cutoff, "events", row.id)),
      mode,
    ).flatMap((row) => {
      const extent = eventExtent(row, mode);
      if (!extent || !shownEntity(row.locationId)) return [];
      // A journey is left out when the cutoff hides the place it leaves from.
      const fromLocationId = row.travelledFromId;
      if (fromLocationId !== null && !shownEntity(fromLocationId)) return [];
      // An event running past the cutoff shows as running up to it, and a
      // journey's arrival after the cutoff isn't told (see map-positions).
      const endsAfterCutoff = cutoff !== null && extent.end > cutoff.at;
      if (cutoff && endsAfterCutoff) extent.end = cutoff.at;
      const arrives = endsAfterCutoff ? null : extent.end;
      const entityIds = row.entities
        .map((link) => link.entityId)
        .filter(shownEntity);
      const source = { kind: "event" as const, id: row.id };
      for (const entityId of entityIds) {
        if (fromLocationId === null) {
          visits.push({
            entityId,
            locationId: row.locationId,
            at: extent.start,
            source,
            journey: null,
          });
          continue;
        }
        // A journey leaves at its start and arrives at its end (see
        // map-positions). One that arrives after the cutoff is still on
        // the way there.
        visits.push({
          entityId,
          locationId: fromLocationId,
          at: extent.start,
          source,
          journey: { toLocationId: row.locationId, arrives },
        });
        if (arrives !== null) {
          visits.push({
            entityId,
            locationId: row.locationId,
            at: arrives,
            source,
            journey: null,
          });
        }
      }
      return [
        {
          id: row.id,
          name: row.name,
          start: extent.start,
          end: extent.end,
          significance: significanceOf(row.id, row.significance),
          eraId: row.eraId,
          locationId: row.locationId,
          fromLocationId,
          entityIds,
        },
      ];
    });

    const scenes: MapScene[] = sceneRows
      .filter((row) => !hides(cutoff, "scenes", row.id))
      .flatMap((row) => {
        const event = row.timelineEvent;
        if (!event || hides(cutoff, "events", event.id)) return [];
        const extent = eventExtent(event, mode);
        if (!extent || !shownEntity(row.locationId)) return [];
        const entityIds = row.characters
          .map((link) => link.entityId)
          .filter(shownEntity);
        for (const entityId of entityIds) {
          visits.push({
            entityId,
            locationId: row.locationId,
            at: extent.start,
            source: { kind: "scene", id: row.id },
            journey: null,
          });
        }
        return [
          {
            id: row.id,
            title: row.title ?? "Untitled scene",
            at: extent.start,
            locationId: row.locationId,
            work: row.chapter.work,
            entityIds,
          },
        ];
      })
      .sort((a, b) => a.at - b.at);

    const shownJourneys = new Set(
      events.filter((event) => event.fromLocationId).map((event) => event.id),
    );
    const travelerIds = [...new Set(visits.map((visit) => visit.entityId))];
    const locationIds = new Set<string>([
      ...pins.map((pin) => pin.entityId),
      ...events.map((event) => event.locationId),
      ...events.flatMap((event) =>
        event.fromLocationId ? [event.fromLocationId] : [],
      ),
      ...scenes.map((scene) => scene.locationId),
    ]);
    const [travelerRows, locationRows] = await Promise.all([
      this.prisma.entity.findMany({
        where: { projectId, id: { in: travelerIds } },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: {
          id: true,
          slug: true,
          name: true,
          type: true,
          statuses: isPublic
            ? publicEntityStatusesInclude
            : entityStatusesInclude,
        },
      }),
      this.prisma.entity.findMany({
        where: { projectId, id: { in: [...locationIds] } },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: placeSelect,
      }),
    ]);

    const travelers: MapTraveler[] = travelerRows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      type: row.type,
      deaths: [
        ...lifeForMap(
          row.statuses.flatMap((status) => {
            const position = statusPosition(status, mode);
            return position === null || hides(cutoff, "statuses", status.id)
              ? []
              : [{ status: status.status, position }];
          }),
        ).deaths,
      ],
    }));

    const eras = eraRows
      .filter((row) => !hides(cutoff, "eras", row.id))
      .map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        color: row.color,
        start: row.startDate,
        end: cutoff ? Math.min(row.endDate, cutoff.at) : row.endDate,
      }));

    const positions: number[] = [];
    if (project.timelineStart !== null) positions.push(project.timelineStart);
    if (project.timelineEnd !== null) positions.push(project.timelineEnd);
    for (const era of eras) positions.push(era.start, era.end);
    for (const event of events) positions.push(event.start, event.end);
    for (const scene of scenes) positions.push(scene.at);
    const range = rangeOf(positions);

    return {
      map: mapSummary(map),
      calendar: {
        timelineMode: mode,
        timelineStart: project.timelineStart,
        timelineEnd:
          cutoff && project.timelineEnd !== null
            ? Math.min(project.timelineEnd, cutoff.at)
            : project.timelineEnd,
        timelineLabelPrefix: project.timelineLabelPrefix,
        timelineLabelSuffix: project.timelineLabelSuffix,
        timelineBeforeZeroPrefix: project.timelineBeforeZeroPrefix,
        timelineBeforeZeroSuffix: project.timelineBeforeZeroSuffix,
        timelineZeroSide: zeroSide(project.timelineZeroSide),
        mapRange: mapRangeUpTo(storedMapRange(project), cutoff?.at ?? null),
      },
      // The public slider stops at the cutoff.
      range:
        range && cutoff
          ? {
              start: Math.min(range.start, cutoff.at),
              end: Math.min(range.end, cutoff.at),
            }
          : range,
      eras,
      // A pin's other maps show the pinned place, so they are shown with it.
      // A pin names its place by entityId, which showAsOf doesn't treat as
      // the place's own id, so the name it goes by at the cutoff is set here.
      pins: pins
        .filter((pin) => shownEntity(pin.entityId))
        .map((pin) => ({ ...pin, ...cutoff?.asOf.get(pin.entityId) })),
      // A route is shown only when both places it joins are, and a
      // journey's route only with its journey.
      routes: routes.filter(
        (route) =>
          shownEntity(route.fromEntityId) &&
          shownEntity(route.toEntityId) &&
          (route.eventId === null || shownJourneys.has(route.eventId)),
      ),
      events,
      scenes,
      visits,
      travelers,
      locations: locationRows.filter((row) =>
        shownEntity(row.id),
      ) satisfies MapPlace[],
    };
  }
}
