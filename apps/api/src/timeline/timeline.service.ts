import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { EventDeletionImpact } from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import { Visibility } from "../world-access/visibility";
import { PrismaService } from "../prisma/prisma.service";
import { secretFlag } from "../world-access/record-secrets";
import { writeKnowledge } from "../knowledge/knowledge-writes";
import { AppConfig } from "../config/app.config";
import {
  AuditLedgerService,
  LedgerChange,
  LedgerWriter,
} from "../audit/audit-ledger.service";
import { RecordSnapshot, Tx } from "../audit/record-snapshot";
import {
  resolveEntitySlug,
  resolveEntitySlugs,
} from "../common/utils/resolve-slugs";
import { AuditContext } from "../audit/audit.types";
import { assertAsExpected } from "../audit/expected-values";
import { CreateTimelineEventDto } from "./dto/create-timeline-event.dto";
import { UpdateTimelineEventDto } from "./dto/update-timeline-event.dto";
import {
  endOf,
  EraRange,
  EventDates,
  eventExtent,
  expandEraToContain,
  calendarSelect,
  lastDateOf,
  sortChronologically,
  startOf,
  statusCalendarOf,
  type StatusCalendar,
} from "./era-calendar";
import { requestedEventDate, type RequestedDate } from "./requested-date";
import {
  calendarForWrite,
  loadStatusCalendar,
} from "../entities/entity-statuses";
import { withNamesAndAges } from "../entities/entity-moments";
import { eventDeletionImpact } from "./event-deletion-impact";
import { assertJourneyTravelers } from "./journey-travelers";
import { createSections, saveSections } from "../sections/section-writes";
import { withSectionsFor } from "../sections/section-reads";

/** An era locked for an event write, with its range and its state before the write. */
interface LockedEra {
  id: string;
  before: RecordSnapshot | null;
  range: EraRange;
}

export const timelineEventInclude = {
  // Lore articles about the event, listed with it on the timeline.
  loreArticles: {
    orderBy: { title: "asc" as const },
    select: { id: true, title: true, slug: true },
  },
  entities: {
    include: {
      entity: {
        select: {
          id: true,
          name: true,
          slug: true,
          type: true,
        },
      },
    },
  },
  era: {
    select: {
      id: true,
      name: true,
      slug: true,
      color: true,
      startDate: true,
      endDate: true,
    },
  },
  location: { select: { id: true, name: true, slug: true } },
  travelledFrom: { select: { id: true, name: true, slug: true } },
  statusChanges: {
    orderBy: [{ entity: { name: "asc" } }, { position: "asc" }],
    select: {
      id: true,
      status: true,
      secret: true,
      entity: { select: { id: true, name: true, slug: true, type: true } },
    },
  },
} satisfies Prisma.TimelineEventInclude;

/** What a request can say about an event's dates; see requested-date.ts. */
interface RequestedEventDates extends RequestedDate {
  endDate?: string | null;
  endDateValue?: number | null;
  endDateWritten?: string | null;
}

/** The date columns a request sets; those of an end it leaves out are absent. */
function eventDates(
  sent: RequestedEventDates,
  stored: EventDates | null,
  calendar: StatusCalendar,
): { date: string } & Partial<EventDates> {
  const start = requestedEventDate(
    sent,
    stored && startOf(stored),
    calendar,
    "The event's date",
  );
  const end = requestedEventDate(
    {
      date: sent.endDate,
      dateValue: sent.endDateValue,
      dateWritten: sent.endDateWritten,
    },
    stored && endOf(stored),
    calendar,
    "The event's end date",
  );
  const date = start?.date ?? stored?.date;
  if (!date) throw new BadRequestException("An event needs a date.");
  return {
    ...start,
    date,
    ...(end && {
      endDate: end.date,
      endDateValue: end.dateValue,
      endDateWritten: end.dateWritten,
    }),
  };
}

/** The id of the location entity an event is set at. */
function resolveLocationSlug(
  db: Tx,
  projectId: string,
  slug: string,
): Promise<string> {
  return resolveEntitySlug(db, projectId, slug, "locationSlug", "LOCATION");
}

/** A map whose journey routes an event's write removed, as it was before. */
interface MapChange {
  mapId: string;
  before: RecordSnapshot | null;
}

/**
 * Refuses a journey (an event with a travelled-from place) that lacks a
 * destination or an end date, or that leaves from where it arrives.
 */
function assertJourney(event: {
  travelledFromId: string | null;
  locationId: string | null;
  endDate: string | null;
  endDateValue: number | null;
}): void {
  if (event.travelledFromId === null) return;
  if (event.locationId === null) {
    throw new BadRequestException(
      "A journey needs a location: where it arrives. Set locationSlug, or clear travelledFromSlug.",
    );
  }
  if (event.locationId === event.travelledFromId) {
    throw new BadRequestException(
      "A journey arrives somewhere other than where it leaves from.",
    );
  }
  if (event.endDate === null && event.endDateValue === null) {
    throw new BadRequestException(
      "A journey needs an end date: when it arrives.",
    );
  }
}

/** An event row as travelersToCheck reads it. */
type JourneyRow = EventDates & {
  travelledFromId: string | null;
  entities: { entityId: string }[];
};

/**
 * The travelers an edit to a journey must check (see assertJourneyTravelers):
 * all of them when the event becomes a journey or the journey leaves from
 * another place or at another time, and otherwise only those the edit adds.
 * An edit that adds nobody and leaves the departure as it was checks none,
 * so a journey whose travelers were already elsewhere when it leaves can
 * still be renamed, described, or rid of a traveler.
 */
function travelersToCheck(
  before: JourneyRow,
  after: JourneyRow,
  calendar: StatusCalendar,
): string[] {
  if (after.travelledFromId === null) return [];
  const travelers = after.entities.map((link) => link.entityId);
  const departureMoved =
    before.travelledFromId !== after.travelledFromId ||
    eventExtent(before, calendar)?.start !==
      eventExtent(after, calendar)?.start;
  if (departureMoved) return travelers;
  const already = new Set(before.entities.map((link) => link.entityId));
  return travelers.filter((id) => !already.has(id));
}

/**
 * The history entry a write recorded for the event. Undoing it reverts the
 * write and any era growth the write caused. Null without an audit context.
 */
function historyEntryId(ledger: LedgerWriter, eventId: string): string | null {
  return ledger.entryIdFor("TimelineEvent", eventId) ?? null;
}

@Injectable()
export class TimelineService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private config: AppConfig,
  ) {}

  async create(
    projectId: string,
    dto: CreateTimelineEventDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const entityIds = await resolveEntitySlugs(
        tx,
        projectId,
        dto.entitySlugs,
        "entitySlugs",
      );
      const eraId = dto.eraSlug
        ? await this.resolveEraSlug(tx, projectId, dto.eraSlug)
        : undefined;
      const locationId = dto.locationSlug
        ? await resolveLocationSlug(tx, projectId, dto.locationSlug)
        : undefined;
      const travelledFromId = dto.travelledFromSlug
        ? await resolveEntitySlug(
            tx,
            projectId,
            dto.travelledFromSlug,
            "travelledFromSlug",
            "LOCATION",
          )
        : undefined;
      const era = await this.lockEra(tx, ledger, projectId, eraId ?? null);
      // Without a sortOrder the event follows every existing one among the
      // events that share its date.
      const sortOrder =
        dto.sortOrder ??
        ((
          await tx.timelineEvent.aggregate({
            where: { projectId },
            _max: { sortOrder: true },
          })
        )._max.sortOrder ?? 0) + 1;

      const calendar = await calendarForWrite(tx, projectId);
      const row = await tx.timelineEvent.create({
        data: {
          projectId,
          name: dto.name,
          description: dto.description,
          ...eventDates(dto, null, calendar),
          sortOrder,
          periodStart: dto.periodStart,
          periodEnd: dto.periodEnd,
          significance: dto.significance ?? "moderate",
          secret: secretFlag(this.config, dto.secret),
          eraId,
          locationId,
          travelledFromId,
          entities: {
            create: entityIds.map((entityId) => ({ entityId })),
          },
        },
        include: timelineEventInclude,
      });
      const created = await createSections(
        tx,
        this.config,
        {
          projectId,
          model: "TimelineEvent",
          sent: dto,
          sections: dto.sections,
        },
        row,
      );
      await writeKnowledge(tx, projectId, "event", created.id, dto.knowledge);
      assertJourney(created);
      if (created.travelledFromId !== null) {
        await assertJourneyTravelers(tx, calendar, {
          id: created.id,
          projectId,
          travelledFromId: created.travelledFromId,
          dates: created,
          travelerIds: created.entities.map((link) => link.entityId),
        });
      }

      const eraExpanded = await this.recordWithinEra(tx, ledger, projectId, {
        operation: "CREATE",
        event: created,
        era,
      });

      return {
        event: await this.withDisplayName(
          tx,
          projectId,
          eraExpanded ? await this.findRow(projectId, created.id, tx) : created,
          // The author's own write.
          Visibility.all(),
        ),
        historyEntryId: historyEntryId(ledger, created.id),
      };
    });
  }

  /**
   * Events as the workspace and MCP read them: each linked entity carries the
   * other name that applies at the event's date, and their ages then (see
   * withNamesAndAges), from the names and status changes the reader may see.
   * Authors get the description's secret sections with it.
   */
  private async withDisplayName<
    E extends Awaited<ReturnType<TimelineService["findRow"]>>,
  >(db: Tx, projectId: string, event: E, reader: Visibility) {
    const [shown] = await withNamesAndAges(
      db,
      projectId,
      [event],
      reader.momentOptions(),
    );
    return (await withSectionsFor(reader, db, "TimelineEvent", [shown!]))[0]!;
  }

  /** The events the reader may see; filters match only what they may see. */
  async findAllByProject(
    projectId: string,
    filters: { entity?: string; significance?: string },
    visibility: Visibility,
  ) {
    const where: Record<string, unknown> = {
      projectId,
      ...visibility.where.event(),
    };

    if (filters?.significance) {
      where.significance = filters.significance;
    }

    if (filters?.entity) {
      where.entities = {
        some: {
          entity: visibility.where.entityAt(filters.entity),
        },
      };
    }

    const [project, events] = await Promise.all([
      this.prisma.project.findUniqueOrThrow({
        where: { id: projectId },
        select: calendarSelect,
      }),
      this.prisma.timelineEvent.findMany({
        where,
        // Events tied in timeline order keep this order.
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        include: timelineEventInclude,
      }),
    ]);
    return withSectionsFor(
      visibility,
      this.prisma,
      "TimelineEvent",
      await withNamesAndAges(
        this.prisma,
        projectId,
        sortChronologically(events, statusCalendarOf(project)),
        visibility.momentOptions(),
      ),
    );
  }

  /** One event as the reader may see it. */
  async findById(projectId: string, id: string, reader: Visibility) {
    return this.withDisplayName(
      this.prisma,
      projectId,
      await this.findRow(projectId, id),
      reader,
    );
  }

  private async findRow(projectId: string, id: string, db: Tx = this.prisma) {
    const event = await db.timelineEvent.findFirst({
      where: { id, projectId },
      include: timelineEventInclude,
    });

    if (!event) {
      throw new NotFoundException("Timeline event not found");
    }

    return event;
  }

  async update(
    projectId: string,
    id: string,
    dto: UpdateTimelineEventDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const event = await this.findRow(projectId, id, tx);
      const before = await ledger.capture(
        projectId,
        "TimelineEvent",
        event.id,
        "update",
        { newName: dto.name },
      );
      const eventNow = async () =>
        this.withDisplayName(
          tx,
          projectId,
          await this.findRow(projectId, id, tx),
          // Only authors write events.
          Visibility.all(),
        );
      await assertAsExpected(dto.expected, eventNow, ["entities"]);

      const data: Record<string, unknown> = {};
      if (dto.name !== undefined) data.name = dto.name;
      const { texts } = await saveSections(tx, this.config, {
        projectId,
        model: "TimelineEvent",
        recordId: event.id,
        sent: dto,
        sections: dto.sections,
        // Only authors write events.
        writer: Visibility.all(),
      });
      Object.assign(data, texts);
      const calendar = await calendarForWrite(tx, projectId);
      Object.assign(data, eventDates(dto, event, calendar));
      if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
      if (dto.periodStart !== undefined) data.periodStart = dto.periodStart;
      if (dto.periodEnd !== undefined) data.periodEnd = dto.periodEnd;
      if (dto.significance !== undefined) data.significance = dto.significance;
      if (dto.secret !== undefined) {
        data.secret = secretFlag(this.config, dto.secret);
      }
      if (dto.locationSlug !== undefined) {
        data.locationId =
          dto.locationSlug === null
            ? null
            : await resolveLocationSlug(tx, projectId, dto.locationSlug);
      }
      if (dto.travelledFromSlug !== undefined) {
        data.travelledFromId =
          dto.travelledFromSlug === null
            ? null
            : await resolveEntitySlug(
                tx,
                projectId,
                dto.travelledFromSlug,
                "travelledFromSlug",
                "LOCATION",
              );
      }

      // Only a change to where the event sits, or to which era it is in, can
      // move it out of its era; other edits leave the era alone even when
      // older data already has the event outside it.
      const placementChanged =
        dto.date !== undefined ||
        dto.endDate !== undefined ||
        dto.dateValue !== undefined ||
        dto.endDateValue !== undefined ||
        dto.dateWritten !== undefined ||
        dto.endDateWritten !== undefined ||
        dto.eraSlug !== undefined;
      const targetEraId =
        dto.eraSlug === undefined
          ? undefined
          : dto.eraSlug
            ? await this.resolveEraSlug(tx, projectId, dto.eraSlug)
            : null;
      if (targetEraId !== undefined) data.eraId = targetEraId;
      // The era is locked before anything is written (see lockEra).
      const era = placementChanged
        ? await this.lockEra(
            tx,
            ledger,
            projectId,
            targetEraId !== undefined
              ? targetEraId
              : (
                  await tx.timelineEvent.findUniqueOrThrow({
                    where: { id: event.id },
                    select: { eraId: true },
                  })
                ).eraId,
          )
        : null;

      if (dto.entitySlugs !== undefined) {
        const entityIds = await resolveEntitySlugs(
          tx,
          projectId,
          dto.entitySlugs,
          "entitySlugs",
        );
        data.entities = {
          deleteMany: {},
          create: entityIds.map((entityId) => ({ entityId })),
        };
      }

      const updated = await tx.timelineEvent.update({
        where: { id: event.id },
        data,
        include: timelineEventInclude,
      });
      await writeKnowledge(tx, projectId, "event", updated.id, dto.knowledge);
      assertJourney(updated);
      if (updated.travelledFromId !== null) {
        await assertJourneyTravelers(tx, calendar, {
          id: updated.id,
          projectId,
          travelledFromId: updated.travelledFromId,
          dates: updated,
          travelerIds: travelersToCheck(event, updated, calendar),
        });
      }
      const mapsChanged =
        dto.locationSlug !== undefined || dto.travelledFromSlug !== undefined
          ? await this.removeStaleJourneyRoutes(tx, ledger, projectId, updated)
          : [];

      const eraExpanded = await this.recordWithinEra(tx, ledger, projectId, {
        operation: "UPDATE",
        event: updated,
        before,
        era,
        mapsChanged,
      });

      return {
        event: await this.withDisplayName(
          tx,
          projectId,
          eraExpanded ? await this.findRow(projectId, updated.id, tx) : updated,
          // The author's own write.
          Visibility.all(),
        ),
        historyEntryId: historyEntryId(ledger, updated.id),
      };
    });
  }

  /** What deleting an event would show players or the public. Authors only. */
  async deletionImpact(
    projectId: string,
    id: string,
  ): Promise<EventDeletionImpact> {
    // One snapshot, so what is hidden and what is listed agree.
    return this.prisma.$transaction(
      async (tx) => {
        const event = await tx.timelineEvent.findFirst({
          where: { id, projectId },
          select: { id: true },
        });
        if (!event) throw new NotFoundException("Timeline event not found");
        return eventDeletionImpact(tx, projectId, event.id);
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  async delete(
    projectId: string,
    id: string,
    audit?: AuditContext,
  ): Promise<{ historyEntryId: string | null }> {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const event = await this.findRow(projectId, id, tx);
      const before = await ledger.capture(
        projectId,
        "TimelineEvent",
        event.id,
        "delete",
      );

      // Entity names and relationships whose period starts or ends at this
      // event, and map region shapes that start at it, keep its date, so the
      // period stays where it was, and the delete then sets their foreign
      // keys to null. Each bound also records
      // the event it lost as its detached event id. Undoing the delete
      // (relinkDetached in audit/record-snapshot.ts) links every bound still
      // marked with this event again, and the copied dates are ignored once
      // more; a bound the author moved or linked elsewhere has lost the
      // marker and stays.
      const start = startOf(event);
      const end = lastDateOf(event);
      const keptStart = {
        startDate: start.date,
        startDateValue: start.dateValue,
        startDateWritten: start.dateWritten,
        startDetachedEventId: event.id,
      };
      const keptEnd = {
        endDate: end.date,
        endDateValue: end.dateValue,
        endDateWritten: end.dateWritten,
        endDetachedEventId: event.id,
      };
      await tx.entityName.updateMany({
        where: { startEventId: event.id },
        data: keptStart,
      });
      await tx.entityName.updateMany({
        where: { endEventId: event.id },
        data: keptEnd,
      });
      await tx.relationship.updateMany({
        where: { startEventId: event.id },
        data: keptStart,
      });
      await tx.relationship.updateMany({
        where: { endEventId: event.id },
        data: keptEnd,
      });
      await tx.mapRegionShape.updateMany({
        where: { projectId, startEventId: event.id },
        data: keptStart,
      });

      // Status changes at this event keep its start date in the same way and
      // are marked as needing a new event until they get one.
      await tx.entityStatus.updateMany({
        where: { eventId: event.id },
        data: {
          ...start,
          detachedEventId: event.id,
        },
      });

      // So do grants known from this event, and the players' present, which
      // the undo links again through a pointer in this entry (playersNowAt).
      await tx.knowledgeGrant.updateMany({
        where: { fromEventId: event.id },
        data: {
          fromDate: start.date,
          fromDateValue: start.dateValue,
          fromDateWritten: start.dateWritten,
          fromDetachedEventId: event.id,
        },
      });
      await tx.project.updateMany({
        where: { id: projectId, playersNowEventId: event.id },
        data: {
          playersNowDate: start.date,
          playersNowValue: start.dateValue,
          playersNowWritten: start.dateWritten,
        },
      });

      await tx.timelineEvent.delete({ where: { id: event.id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "TimelineEvent",
        targetId: event.id,
        before,
      });
      return { historyEntryId: historyEntryId(ledger, event.id) };
    });
  }

  /**
   * Locks the era an event write leaves the event in, and reads its range.
   * Call it before writing anything: every write that locks an era and its
   * events takes the events' locks first and the era's last, with no row
   * written in between (see compareLockOrder), so this write and an era
   * move, delete, or undo never wait on each other in a cycle. Returns null
   * when the event will be in no era.
   */
  private async lockEra(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    eraId: string | null,
  ): Promise<LockedEra | null> {
    if (!eraId) return null;
    const before = await ledger.capture(projectId, "Era", eraId, "update");
    const range = await tx.era.findUnique({
      where: { id: eraId },
      select: { startDate: true, endDate: true },
    });
    if (!range) {
      throw new BadRequestException(
        "The era was deleted while this change was being saved. Choose another era.",
      );
    }
    return { id: eraId, before, range };
  }

  /**
   * Records an event's CREATE or UPDATE entry and keeps the event inside its
   * era, locked earlier by lockEra. When the write leaves the event outside
   * the era's range, the era grows to contain it (see expandEraToContain),
   * and the era's entry joins the event's operation so one undo reverts
   * both. Returns whether the era changed.
   */
  private async recordWithinEra(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    write: {
      operation: Extract<LedgerChange, "CREATE" | "UPDATE">;
      event: EventDates & { id: string };
      before?: RecordSnapshot | null;
      era: LockedEra | null;
      /** Maps the write changed, recorded in the event's operation. */
      mapsChanged?: MapChange[];
    },
  ): Promise<boolean> {
    const { event, era } = write;
    let expanded: EraRange | null = null;
    if (era) {
      expanded = expandEraToContain(
        era.range,
        event,
        await loadStatusCalendar(tx, projectId),
      );
      if (expanded) {
        await tx.era.update({
          where: { id: era.id },
          data: {
            ...expanded,
            ...(expanded.startDate !== era.range.startDate && {
              startWritten: null,
            }),
            ...(expanded.endDate !== era.range.endDate && { endWritten: null }),
          },
        });
      }
    }

    const mapsChanged = write.mapsChanged ?? [];
    const operationId = await ledger.record({
      projectId,
      operation: write.operation,
      model: "TimelineEvent",
      targetId: event.id,
      before: write.before,
      opensOperation: expanded !== null || mapsChanged.length > 0,
    });

    if (expanded && era) {
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Era",
        targetId: era.id,
        before: era.before,
        operationId,
      });
    }
    for (const map of mapsChanged) {
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Map",
        targetId: map.mapId,
        before: map.before,
        operationId,
      });
    }
    return expanded !== null;
  }

  /**
   * Removes the event's journey routes that no longer join its two places,
   * or all of them once it is no longer a journey, so a map never draws a
   * journey between places it doesn't go. Each map is captured before its
   * routes go, and the caller records the maps in the event's operation, so
   * one undo puts the places and the routes back together.
   */
  private async removeStaleJourneyRoutes(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    event: {
      id: string;
      locationId: string | null;
      travelledFromId: string | null;
    },
  ): Promise<MapChange[]> {
    const { locationId, travelledFromId } = event;
    // Routes store their ends in id order (see MapsService.drawRoute).
    const ends =
      locationId === null || travelledFromId === null
        ? null
        : [locationId, travelledFromId].sort();
    const stale = (
      await tx.mapRoute.findMany({
        where: { eventId: event.id },
        select: { id: true, mapId: true, fromEntityId: true, toEntityId: true },
      })
    ).filter(
      (route) =>
        !ends || route.fromEntityId !== ends[0] || route.toEntityId !== ends[1],
    );
    const changes: MapChange[] = [];
    const mapIds = [...new Set(stale.map((route) => route.mapId))].sort();
    for (const mapId of mapIds) {
      const before = await ledger.capture(projectId, "Map", mapId, "update");
      await tx.mapRoute.deleteMany({
        where: {
          id: {
            in: stale
              .filter((route) => route.mapId === mapId)
              .map((route) => route.id),
          },
        },
      });
      changes.push({ mapId, before });
    }
    return changes;
  }

  private async resolveEraSlug(
    db: Tx,
    projectId: string,
    slug: string,
  ): Promise<string> {
    const era = await db.era.findUnique({
      where: { projectId_slug: { projectId, slug } },
      select: { id: true },
    });
    if (!era) {
      throw new BadRequestException(`eraSlug "${slug}" matches no era.`);
    }
    return era.id;
  }
}
