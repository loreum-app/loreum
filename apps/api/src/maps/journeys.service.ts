import { BadRequestException, Injectable } from "@nestjs/common";
import type { RecordJourneyResponse } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { EntitiesService } from "../entities/entities.service";
import { TimelineService } from "../timeline/timeline.service";
import {
  calendarLabels,
  customDateLabel,
  parseIsoDate,
  timelineMode,
} from "../timeline/era-calendar";
import { resolveEntitySlug } from "../common/utils/resolve-slugs";
import { MapsService } from "./maps.service";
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
        const fromId = await resolveEntitySlug(
          this.prisma,
          projectId,
          dto.fromSlug,
          "fromSlug",
          "LOCATION",
        );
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
