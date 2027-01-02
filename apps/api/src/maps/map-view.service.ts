import { Injectable, NotFoundException } from "@nestjs/common";
import { lifeForMap } from "@loreum/references";
import type {
  MapEvent,
  MapPlace,
  MapRoute,
  MapScene,
  MapTraveler,
  MapView,
  MapVisitView,
  Significance,
} from "@loreum/types";
import type { Project } from "../../generated/prisma/client";
import { PUBLIC_READER, Visibility } from "../world-access/visibility";
import { PrismaService } from "../prisma/prisma.service";
import {
  entityStatusesInclude,
  mapStatuses,
} from "../entities/entity-statuses";
import { secretRowsWhere } from "../entities/shown-secrets";
import {
  hides,
  inShownNameOrder,
  bandEndUpTo,
  mapRangeUpTo,
  settingUpTo,
  showAsOf,
  shownName,
} from "../projects/story-cutoff";
import { storedMapRange } from "../projects/projects.service";
import {
  eventDatesSelect,
  eventExtent,
  extentWritten,
  sortChronologically,
  statusCalendarOf,
  zeroSide,
} from "../timeline/era-calendar";
import { mapSummary, mapSummarySelect, MapsService } from "./maps.service";
import { contentsOf, contentsShownTo, pinsShownTo } from "./map-contents";
import {
  eventVisits,
  sceneVisits,
  visitEventOrder,
  visitSceneOrder,
} from "./visits";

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
const linkedEntitySelect = {
  entityId: true,
  entity: { select: { name: true } },
} as const;

/**
 * Builds what a map shows: its pins, the events and scenes set at locations,
 * the visits they make (see map-positions in @loreum/references), the
 * entities that make them with their lives, and the timeline around them.
 * Clients compute positions at a time from the visits, so moving the time
 * slider needs no further reads.
 */
@Injectable()
export class MapViewService {
  constructor(
    private prisma: PrismaService,
    private maps: MapsService,
  ) {}

  /** The maps the public wiki lists: those of a place the cutoff doesn't hide. */
  async publicMaps(project: Project) {
    // The same list, counts included, as a player gets (MapsService.list).
    return this.maps.list(
      project.id,
      await Visibility.load(this.prisma, project.id, PUBLIC_READER),
    );
  }

  async build(
    project: Project,
    mapSlug: string,
    reader: Visibility,
  ): Promise<MapView> {
    const projectId = project.id;
    const calendar = statusCalendarOf(project);
    const cutoff = reader.hidden;

    const map = await this.prisma.map.findUnique({
      where: { projectId_slug: { projectId, slug: mapSlug } },
      // Only pins the reader may see are counted.
      select: {
        ...mapSummarySelect,
        _count: {
          select: {
            placements: { where: pinsShownTo(reader) },
          },
        },
      },
    });
    // A map of a place the reader may not see reads as missing.
    if (!map || hides(cutoff, "entities", map.location?.id)) {
      throw new NotFoundException("Map not found");
    }

    // One snapshot, so a visit never names an event or scene the view lacks.
    const [stored, eventRows, sceneRows, eraRows] =
      await this.prisma.$transaction(
        async (tx) =>
          Promise.all([
            contentsOf(tx, { projectId, id: map.id }),
            tx.timelineEvent.findMany({
              where: { projectId, locationId: { not: null } },
              orderBy: visitEventOrder,
              select: {
                id: true,
                name: true,
                ...eventDatesSelect,
                sortOrder: true,
                significance: true,
                eraId: true,
                locationId: true,
                travelledFromId: true,
                entities: {
                  where: { entity: { type: { not: "LOCATION" } } },
                  orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
                  select: linkedEntitySelect,
                },
              },
            }),
            tx.scene.findMany({
              where: {
                projectId,
                locationId: { not: null },
                timelineEventId: { not: null },
              },
              orderBy: visitSceneOrder,
              select: {
                id: true,
                title: true,
                locationId: true,
                timelineEvent: {
                  select: {
                    id: true,
                    ...eventDatesSelect,
                  },
                },
                chapter: {
                  select: { work: { select: { slug: true, title: true } } },
                },
                characters: {
                  where: { entity: { type: { not: "LOCATION" } } },
                  orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
                  select: linkedEntitySelect,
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

    const { layersHolding, pins, routes, regions, hidesJourney } =
      contentsShownTo(reader, stored);
    const shownEntity = (id: string | null | undefined): id is string =>
      typeof id === "string" && !hides(cutoff, "entities", id);
    /** The shown entities linked to an event or scene, by shown name. */
    const linkedIds = (
      links: { entityId: string; entity: { name: string } }[],
    ) =>
      inShownNameOrder(
        cutoff,
        links.map((link) => ({ id: link.entityId, name: link.entity.name })),
      )
        .map((entity) => entity.id)
        .filter(shownEntity);

    // A player reads of the story what the public does, so a place, character,
    // or event revealed to them shows on the map, but not as part of a scene.
    const publicCutoff =
      reader.audience === "player" && reader.readsStoryboard
        ? (await Visibility.load(this.prisma, projectId, PUBLIC_READER)).hidden
        : null;
    const inStory = (kind: "entities" | "events", id: string) =>
      !hides(publicCutoff, kind, id);

    const visits: MapVisitView[] = [];
    const events: MapEvent[] = sortChronologically(
      eventRows.filter((row) => !hides(cutoff, "events", row.id)),
      calendar,
    ).flatMap((row) => {
      const extent = eventExtent(row, calendar);
      if (!extent || !shownEntity(row.locationId)) return [];
      // A journey is left out when the cutoff hides the place it leaves from.
      const fromLocationId = row.travelledFromId;
      if (fromLocationId !== null && !shownEntity(fromLocationId)) return [];
      // So is one the map would show going to, from, or along something on a
      // secret layer.
      if (
        fromLocationId !== null &&
        hidesJourney({
          id: row.id,
          locationId: row.locationId,
          travelledFromId: fromLocationId,
        })
      ) {
        return [];
      }
      // An event running past the cutoff shows as running up to it, and a
      // journey's arrival after the cutoff isn't told (see map-positions).
      const open = !!cutoff?.openEvents.has(row.id);
      const { startWritten, endWritten } = extentWritten(row, calendar);
      const running = !!cutoff && (open || extent.end > cutoff.at);
      if (cutoff) extent.end = bandEndUpTo(extent.end, open, cutoff);
      const arrives = open ? null : extent.end;
      const entityIds = linkedIds(row.entities);
      visits.push(
        ...eventVisits(
          {
            id: row.id,
            locationId: row.locationId,
            travelledFromId: fromLocationId,
          },
          extent.start,
          arrives,
          entityIds,
        ),
      );
      return [
        {
          id: row.id,
          name: row.name,
          start: extent.start,
          end: extent.end,
          ...(startWritten && { startWritten }),
          ...(endWritten && !running && { endWritten }),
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
        if (
          !event ||
          hides(cutoff, "events", event.id) ||
          !inStory("events", event.id)
        ) {
          return [];
        }
        const extent = eventExtent(event, calendar);
        if (
          !extent ||
          !shownEntity(row.locationId) ||
          !inStory("entities", row.locationId)
        ) {
          return [];
        }
        const { startWritten } = extentWritten(event, calendar);
        const entityIds = linkedIds(row.characters).filter((id) =>
          inStory("entities", id),
        );
        visits.push(
          ...sceneVisits(
            { id: row.id, locationId: row.locationId },
            extent.start,
            entityIds,
          ),
        );
        return [
          {
            id: row.id,
            title: row.title ?? "Untitled scene",
            at: extent.start,
            ...(startWritten && { atWritten: startWritten }),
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
    const shownRoutes = routes.filter(
      (route) => route.eventId === null || shownJourneys.has(route.eventId),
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
          statuses: {
            ...entityStatusesInclude,
            where: secretRowsWhere(reader.shownSecrets),
          },
        },
      }),
      this.prisma.entity.findMany({
        where: { projectId, id: { in: [...locationIds] } },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: placeSelect,
      }),
    ]);

    const travelers: MapTraveler[] = inShownNameOrder(cutoff, travelerRows).map(
      (row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        type: row.type,
        deaths: [
          ...lifeForMap(
            mapStatuses(
              row.statuses.filter(
                (status) => !hides(cutoff, "statuses", status.id),
              ),
              calendar,
            ),
          ).deaths,
        ],
      }),
    );

    // Pins come ordered by their places' stored names.
    const pinsInShownOrder = cutoff?.asOf.size
      ? [...pins].sort(
          (a, b) =>
            a.name.localeCompare(b.name) || (a.entityId < b.entityId ? -1 : 1),
        )
      : pins;
    // Routes come ordered by the stored names of the places they join.
    const placeNames = new Map(
      locationRows.map((row) => [row.id, shownName(cutoff, row)]),
    );
    const routesInShownOrder = (shown: MapRoute[]) =>
      cutoff?.asOf.size
        ? [...shown].sort(
            (a, b) =>
              placeNames
                .get(a.fromEntityId)!
                .localeCompare(placeNames.get(b.fromEntityId)!) ||
              placeNames
                .get(a.toEntityId)!
                .localeCompare(placeNames.get(b.toEntityId)!) ||
              (a.id < b.id ? -1 : 1),
          )
        : shown;

    const eras = eraRows
      .filter((row) => !hides(cutoff, "eras", row.id))
      .map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        color: row.color,
        start: row.startDate,
        end: cutoff
          ? bandEndUpTo(row.endDate, cutoff.openEras.has(row.id), cutoff)
          : row.endDate,
      }));

    const timelineEnd = settingUpTo(project.timelineEnd, cutoff);
    const positions: number[] = [];
    if (project.timelineStart !== null) positions.push(project.timelineStart);
    if (timelineEnd !== null) positions.push(timelineEnd);
    for (const era of eras) positions.push(era.start, era.end);
    for (const event of events) positions.push(event.start, event.end);
    for (const scene of scenes) positions.push(scene.at);
    for (const { at } of regions.flatMap((region) => region.shapes)) {
      if (at !== null) positions.push(at);
    }
    const range = rangeOf(positions);

    // Named here as well as where the response is redacted: a caller that
    // takes names out of the view would leave their ids behind.
    return showAsOf(cutoff, {
      map: mapSummary(map),
      calendar: {
        timelineMode: calendar.mode,
        timelineStart: project.timelineStart,
        timelineEnd,
        timelineLabelPrefix: project.timelineLabelPrefix,
        timelineLabelSuffix: project.timelineLabelSuffix,
        timelineBeforeZeroPrefix: project.timelineBeforeZeroPrefix,
        timelineBeforeZeroSuffix: project.timelineBeforeZeroSuffix,
        timelineZeroSide: zeroSide(project.timelineZeroSide),
        timelineCalendar: calendar.months,
        mapRange: mapRangeUpTo(storedMapRange(project), cutoff),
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
      layers: layersHolding(shownRoutes),
      // A pin's other maps show the pinned place, so they are shown with it.
      // A pin names its place by entityId, which showAsOf doesn't treat as
      // the place's own id, so contentsShownTo sets the name it goes by at the
      // cutoff.
      pins: pinsInShownOrder,
      // A route is shown only when both places it joins are, and a
      // journey's route only with its journey.
      routes: routesInShownOrder(shownRoutes),
      regions,
      events,
      scenes,
      visits,
      travelers,
      locations: inShownNameOrder(
        cutoff,
        locationRows.filter((row) => shownEntity(row.id)),
      ) satisfies MapPlace[],
    });
  }
}
