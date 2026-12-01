import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { Tx } from "../audit/record-snapshot";
import { resolveEntitySlugs } from "../common/utils/resolve-slugs";
import { AuditContext } from "../audit/audit.types";
import { CreateTimelineEventDto } from "./dto/create-timeline-event.dto";
import { UpdateTimelineEventDto } from "./dto/update-timeline-event.dto";

const eventInclude = {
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
  era: { select: { id: true, name: true, slug: true, color: true } },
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
        include: eventInclude,
      });

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "TimelineEvent",
        targetId: created.id,
      });

      return created;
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
      include: eventInclude,
    });
  }

  async findById(projectId: string, id: string, db: Tx = this.prisma) {
    const event = await db.timelineEvent.findFirst({
      where: { id, projectId },
      include: eventInclude,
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
        { renaming: dto.name !== undefined },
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
        include: eventInclude,
      });

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "TimelineEvent",
        targetId: updated.id,
        before,
      });

      return updated;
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
