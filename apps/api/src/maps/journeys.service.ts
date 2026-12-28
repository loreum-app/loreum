import { BadRequestException, Injectable } from "@nestjs/common";
import { endsBeforeStart } from "@loreum/references";
import type {
  CreateTimelineEventRequest,
  RecordJourneyResponse,
} from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { EntitiesService } from "../entities/entities.service";
import { TimelineService } from "../timeline/timeline.service";
import { loadStatusCalendar } from "../entities/entity-statuses";
import { dateMoment, storedDateLabel } from "../timeline/era-calendar";
import { requestedEventDate } from "../timeline/requested-date";
import { resolveEntitySlug } from "../common/utils/resolve-slugs";
import { MapsService } from "./maps.service";
import { RecordJourneyDto } from "./dto/record-journey.dto";

/**
 * Records a party's journey on a map: the destination when it is new, its
 * pin when it has none on the map, the journey's timeline event, and the
 * journey's route, and an arrival event when asked. The services that own
 * each record write it, inside one ledger batch, so the journey is one
 * history entry and one undo reverses all of it. The timeline service checks
 * the travelers can leave together (see assertJourneyTravelers), as it does
 * for every write to a journey event.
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
        if (new Set(dto.travelerSlugs).size !== dto.travelerSlugs.length) {
          throw new BadRequestException("A traveler is listed twice.");
        }
        const fromId = await resolveEntitySlug(
          this.prisma,
          projectId,
          dto.fromSlug,
          "fromSlug",
          "LOCATION",
        );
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
            dateWritten: dto.dateWritten,
            endDateWritten: dto.endDateWritten,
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
            layerId: dto.layerId,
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
  ): Promise<
    Pick<CreateTimelineEventRequest, "date" | "dateValue" | "dateWritten">
  > {
    const calendar = await loadStatusCalendar(this.prisma, projectId);
    const leaves = requestedEventDate(
      dto,
      null,
      calendar,
      "The day the journey leaves",
    );
    const arrives = requestedEventDate(
      {
        date: dto.endDate,
        dateValue: dto.endDateValue,
        dateWritten: dto.endDateWritten,
      },
      null,
      calendar,
      "The day the journey arrives",
    );
    const start = leaves && dateMoment(leaves, calendar);
    const end = arrives && dateMoment(arrives, calendar);
    if (!start || !end) {
      throw new BadRequestException(
        "A journey needs the dates it leaves and arrives in the world's calendar: date and endDate as ISO dates in a standard calendar, dateValue and endDateValue in a custom one.",
      );
    }
    if (endsBeforeStart(start, end)) {
      throw new BadRequestException(
        "A journey arrives no earlier than it leaves.",
      );
    }
    return {
      date: storedDateLabel(arrives, calendar)!,
      ...(arrives.dateValue !== null && { dateValue: arrives.dateValue }),
      ...(arrives.dateWritten !== null && {
        dateWritten: arrives.dateWritten,
      }),
    };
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
