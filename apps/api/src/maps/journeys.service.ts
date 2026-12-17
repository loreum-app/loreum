import { BadRequestException, Injectable } from "@nestjs/common";
import {
  countVisits,
  departureAt,
  whereaboutsAt,
  type MapLife,
} from "@loreum/references";
import type { RecordJourneyResponse } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { EntitiesService } from "../entities/entities.service";
import { TimelineService } from "../timeline/timeline.service";
import {
  calendarLabels,
  customDateLabel,
  eventExtent,
  parseIsoDate,
  timelineMode,
} from "../timeline/era-calendar";
import {
  resolveEntitySlug,
  resolveEntitySlugs,
} from "../common/utils/resolve-slugs";
import { MapsService } from "./maps.service";
import { MapViewService } from "./map-view.service";
import { RecordJourneyDto } from "./dto/record-journey.dto";

/**
 * Records a party's journey on a map: the destination when it is new, its
 * pin when it has none on the map, the journey's timeline event, and the
 * journey's route, and an arrival event when asked. The services that own
 * each record write it, inside one ledger batch, so the journey is one
 * history entry and one undo reverses all of it.
 */
@Injectable()
export class JourneysService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private entities: EntitiesService,
    private timeline: TimelineService,
    private maps: MapsService,
    private mapView: MapViewService,
  ) {}

  async record(
    projectId: string,
    mapSlug: string,
    dto: RecordJourneyDto,
    audit: AuditContext,
  ): Promise<RecordJourneyResponse & { historyEntryId: string | null }> {
    const { to } = dto;
    if ((to.slug === undefined) === (to.newPlace === undefined)) {
      throw new BadRequestException(
        "A journey arrives at an existing location (to.slug) or a new place (to.newPlace), not both.",
      );
    }
    if (to.pin && to.slug === undefined) {
      throw new BadRequestException(
        "to.pin places an existing location; a new place has its own x and y.",
      );
    }
    const arrivalDate = await this.arrivalDate(projectId, dto);

    const { result, historyEntryId } = await this.auditLedger.batch(
      projectId,
      audit,
      async () => {
        await this.assertTravelers(projectId, dto.travelerSlugs);
        const fromId = await resolveEntitySlug(
          this.prisma,
          projectId,
          dto.fromSlug,
          "fromSlug",
          "LOCATION",
        );
        await this.assertCanLeave(projectId, mapSlug, dto, fromId);
        const destination = to.newPlace
          ? await this.entities.create(
              projectId,
              {
                type: "LOCATION",
                name: to.newPlace.name,
                location: { waypoint: to.newPlace.waypoint },
              },
              audit,
            )
          : await this.existingLocation(projectId, to.slug!);
        if (fromId === destination.id) {
          throw new BadRequestException(
            "A journey arrives somewhere other than where it leaves from.",
          );
        }
        const { event } = await this.timeline.create(
          projectId,
          {
            name: dto.name ?? `Journey to ${destination.name}`,
            date: dto.date,
            endDate: dto.endDate,
            dateValue: dto.dateValue,
            endDateValue: dto.endDateValue,
            entitySlugs: dto.travelerSlugs,
            locationSlug: destination.slug,
            travelledFromSlug: dto.fromSlug,
          },
          audit,
        );
        const newPin = to.newPlace
          ? { x: to.newPlace.x, y: to.newPlace.y }
          : to.pin;
        const routeId = await this.maps.drawJourney(
          projectId,
          mapSlug,
          {
            eventId: event.id,
            fromSlug: dto.fromSlug,
            toSlug: destination.slug,
            waypoints: dto.waypoints,
            newPin,
          },
          audit,
        );
        const arrival = dto.arrivalEvent
          ? await this.timeline.create(
              projectId,
              {
                name: dto.arrivalEvent.name ?? `Arrival at ${destination.name}`,
                ...arrivalDate,
                entitySlugs: dto.travelerSlugs,
                locationSlug: destination.slug,
              },
              audit,
            )
          : null;
        return {
          eventId: event.id,
          toSlug: destination.slug,
          routeId,
          arrivalEventId: arrival?.event.id ?? null,
        };
      },
      { lockRenames: false },
    );
    return { ...result, historyEntryId };
  }

  /**
   * Checks both ends are in the world's calendar, arriving no earlier than
   * leaving, and returns the arrival as an arrival event's date. In a custom
   * calendar the label comes from the world's calendar, not the request.
   */
  private async arrivalDate(
    projectId: string,
    dto: RecordJourneyDto,
  ): Promise<{ date: string; dateValue?: number }> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: {
        timelineMode: true,
        timelineLabelPrefix: true,
        timelineLabelSuffix: true,
        timelineBeforeZeroPrefix: true,
        timelineBeforeZeroSuffix: true,
        timelineZeroSide: true,
      },
    });
    const custom = timelineMode(project.timelineMode) === "custom";
    let leaves: number | null;
    let arrives: number | null;
    if (custom) {
      leaves = dto.dateValue ?? null;
      arrives = dto.endDateValue ?? null;
    } else {
      leaves = parseIsoDate(dto.date);
      arrives = dto.endDate ? parseIsoDate(dto.endDate) : null;
    }
    if (leaves === null || arrives === null) {
      throw new BadRequestException(
        "A journey needs the dates it leaves and arrives in the world's calendar: date and endDate as ISO dates in a standard calendar, dateValue and endDateValue in a custom one.",
      );
    }
    if (arrives < leaves) {
      throw new BadRequestException(
        "A journey arrives no earlier than it leaves.",
      );
    }
    return custom
      ? {
          date: customDateLabel(arrives, calendarLabels(project)),
          dateValue: arrives,
        }
      : { date: dto.endDate! };
  }

  /** Travelers are entities of this world other than locations. */
  private async assertTravelers(
    projectId: string,
    slugs: string[],
  ): Promise<void> {
    if (new Set(slugs).size !== slugs.length) {
      throw new BadRequestException("A traveler is listed twice.");
    }
    const places = await this.prisma.entity.findMany({
      where: { projectId, slug: { in: slugs }, type: "LOCATION" },
      select: { slug: true },
    });
    if (places.length > 0) {
      throw new BadRequestException(
        `"${places[0]!.slug}" is a location; travelers are characters and other entities that move.`,
      );
    }
  }

  /**
   * Checks the travelers can set out together from `fromId` when the journey
   * leaves, by the rule the journey form applies (departureAt) to the visits
   * the map view shows: each is at that place or has no place yet, and none
   * is dead or on another journey then. Runs before the journey's own event
   * is written, so its departure doesn't count. A refusal names who is where.
   */
  private async assertCanLeave(
    projectId: string,
    mapSlug: string,
    dto: RecordJourneyDto,
    fromId: string,
  ): Promise<void> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    const leaving = eventExtent(
      {
        date: dto.date,
        endDate: null,
        dateValue: dto.dateValue ?? null,
        endDateValue: null,
      },
      timelineMode(project.timelineMode),
    );
    // arrivalDate has already refused a journey without a leaving date.
    if (!leaving) return;
    const travelerIds = await resolveEntitySlugs(
      this.prisma,
      projectId,
      dto.travelerSlugs,
      "travelerSlugs",
    );
    const view = await this.mapView.build(project, mapSlug, "workspace");
    const lives = new Map<string, MapLife>(
      view.travelers.map((traveler) => [
        traveler.id,
        { deaths: traveler.deaths },
      ]),
    );
    const counted = countVisits(view.visits, lives);
    const departure = departureAt(counted, lives, travelerIds, leaving.start);

    const travelerNames = new Map(view.travelers.map((t) => [t.id, t.name]));
    const placeNames = new Map(view.locations.map((p) => [p.id, p.name]));
    const name = (id: string) => travelerNames.get(id) ?? id;
    const placeName = (id: string) => placeNames.get(id) ?? id;
    const are = (ids: string[]) =>
      `${ids.map(name).join(", ")} ${ids.length === 1 ? "is" : "are"}`;
    const problems = departure.problems.map((problem) => {
      switch (problem.kind) {
        case "dead":
          return `${name(problem.entityId)} is dead by then.`;
        case "on the way":
          return `${name(problem.entityId)} is on the way to ${placeName(problem.toLocationId)}.`;
        case "apart":
          return `${are(problem.entityIds)} at ${placeName(problem.locationId)}.`;
      }
    });
    if (
      departure.fromLocationId !== null &&
      departure.fromLocationId !== fromId
    ) {
      const placed = travelerIds.filter(
        (id) =>
          whereaboutsAt(counted, lives, id, leaving.start).kind !== "nowhere",
      );
      problems.push(
        `${are(placed)} at ${placeName(departure.fromLocationId)}.`,
      );
    }
    if (problems.length > 0) {
      throw new BadRequestException(
        `Everyone on a journey leaves from ${placeName(fromId)}. ${problems.join(" ")}`,
      );
    }
  }

  private async existingLocation(projectId: string, slug: string) {
    const id = await resolveEntitySlug(
      this.prisma,
      projectId,
      slug,
      "to.slug",
      "LOCATION",
    );
    return this.prisma.entity.findUniqueOrThrow({
      where: { id },
      select: { id: true, name: true, slug: true },
    });
  }
}
