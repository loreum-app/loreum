import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import {
  AuditLedgerService,
  LedgerChange,
  LedgerWriter,
} from "../audit/audit-ledger.service";
import { RecordSnapshot, Tx } from "../audit/record-snapshot";
import { resolveEntitySlugs } from "../common/utils/resolve-slugs";
import { AuditContext } from "../audit/audit.types";
import { CreateTimelineEventDto } from "./dto/create-timeline-event.dto";
import { UpdateTimelineEventDto } from "./dto/update-timeline-event.dto";
import { expandEraToContain, timelineMode } from "./era-calendar";

export const timelineEventInclude = {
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
};

@Injectable()
export class TimelineService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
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

      const created = await tx.timelineEvent.create({
        data: {
          projectId,
          name: dto.name,
          description: dto.description,
          date: dto.date,
          dateValue: dto.dateValue,
          endDate: dto.endDate,
          endDateValue: dto.endDateValue,
          sortOrder: dto.sortOrder,
          periodStart: dto.periodStart,
          periodEnd: dto.periodEnd,
          significance: dto.significance ?? "moderate",
          eraId,
          entities: {
            create: entityIds.map((entityId) => ({ entityId })),
          },
        },
        include: timelineEventInclude,
      });

      const eraExpanded = await this.recordWithinEra(tx, ledger, projectId, {
        operation: "CREATE",
        event: created,
      });

      return eraExpanded ? this.findById(projectId, created.id, tx) : created;
    });
  }

  async findAllByProject(
    projectId: string,
    filters?: { entity?: string; significance?: string },
  ) {
    const where: Record<string, unknown> = { projectId };

    if (filters?.significance) {
      where.significance = filters.significance;
    }

    if (filters?.entity) {
      where.entities = {
        some: { entity: { slug: filters.entity } },
      };
    }

    return this.prisma.timelineEvent.findMany({
      where,
      orderBy: { sortOrder: "asc" },
      include: timelineEventInclude,
    });
  }

  async findById(projectId: string, id: string, db: Tx = this.prisma) {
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
      const event = await this.findById(projectId, id, tx);
      const before = await ledger.capture(
        projectId,
        "TimelineEvent",
        event.id,
        "update",
        { newName: dto.name },
      );

      const data: Record<string, unknown> = {};
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.date !== undefined) data.date = dto.date;
      if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
      if (dto.periodStart !== undefined) data.periodStart = dto.periodStart;
      if (dto.periodEnd !== undefined) data.periodEnd = dto.periodEnd;
      if (dto.significance !== undefined) data.significance = dto.significance;
      if (dto.dateValue !== undefined) data.dateValue = dto.dateValue;
      if (dto.endDate !== undefined) data.endDate = dto.endDate;
      if (dto.endDateValue !== undefined) data.endDateValue = dto.endDateValue;

      if (dto.eraSlug !== undefined) {
        data.eraId = dto.eraSlug
          ? await this.resolveEraSlug(tx, projectId, dto.eraSlug)
          : null;
      }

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

      // Only a change to where the event sits, or to which era it is in, can
      // move it out of its era; other edits leave the era alone even when
      // older data already has the event outside it.
      const placementChanged =
        dto.date !== undefined ||
        dto.endDate !== undefined ||
        dto.dateValue !== undefined ||
        dto.endDateValue !== undefined ||
        dto.eraSlug !== undefined;

      const eraExpanded = await this.recordWithinEra(tx, ledger, projectId, {
        operation: "UPDATE",
        event: updated,
        before,
        containInEra: placementChanged,
      });

      return eraExpanded ? this.findById(projectId, updated.id, tx) : updated;
    });
  }

  async delete(projectId: string, id: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const event = await this.findById(projectId, id, tx);
      const before = await ledger.capture(
        projectId,
        "TimelineEvent",
        event.id,
        "delete",
      );

      await tx.timelineEvent.delete({ where: { id: event.id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "TimelineEvent",
        targetId: event.id,
        before,
      });
    });
  }

  /**
   * Records an event's CREATE or UPDATE entry and keeps the event inside its
   * era. When the write leaves the event outside its era's range, the era
   * grows to contain it (see expandEraToContain), and the era's entry joins
   * the event's operation so one undo reverts both. Returns whether the era
   * changed.
   */
  private async recordWithinEra(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    write: {
      operation: Extract<LedgerChange, "CREATE" | "UPDATE">;
      event: {
        id: string;
        eraId: string | null;
        date: string;
        endDate: string | null;
        dateValue: number | null;
        endDateValue: number | null;
      };
      before?: RecordSnapshot | null;
      containInEra?: boolean;
    },
  ): Promise<boolean> {
    const { event } = write;
    let eraBefore: RecordSnapshot | null = null;
    let expanded: { startDate: number; endDate: number } | null = null;

    if (event.eraId && write.containInEra !== false) {
      eraBefore = await ledger.capture(projectId, "Era", event.eraId, "update");
      const [era, project] = await Promise.all([
        tx.era.findUniqueOrThrow({
          where: { id: event.eraId },
          select: { startDate: true, endDate: true },
        }),
        tx.project.findUniqueOrThrow({
          where: { id: projectId },
          select: { timelineMode: true },
        }),
      ]);
      expanded = expandEraToContain(
        era,
        event,
        timelineMode(project.timelineMode),
      );
      if (expanded) {
        await tx.era.update({ where: { id: event.eraId }, data: expanded });
      }
    }

    const operationId = await ledger.record({
      projectId,
      operation: write.operation,
      model: "TimelineEvent",
      targetId: event.id,
      before: write.before,
      opensOperation: expanded !== null,
    });

    if (expanded && event.eraId) {
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Era",
        targetId: event.eraId,
        before: eraBefore,
        operationId,
      });
    }
    return expanded !== null;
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
