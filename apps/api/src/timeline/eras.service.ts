import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { secretFlag } from "../world-access/record-secrets";
import { writeKnowledge } from "../knowledge/knowledge-writes";
import { AppConfig } from "../config/app.config";
import { Visibility } from "../world-access/visibility";
import { assertAsExpected } from "../audit/expected-values";
import {
  AuditLedgerService,
  compareLockOrder,
} from "../audit/audit-ledger.service";
import { lockRecord, RecordSnapshot, Tx } from "../audit/record-snapshot";
import { AuditContext } from "../audit/audit.types";
import { CreateEraDto } from "./dto/create-era.dto";
import { UpdateEraDto } from "./dto/update-era.dto";
import { ShiftEraDto } from "./dto/shift-era.dto";
import { generateUniqueSlug } from "../common/utils/slug";
import { timelineEventInclude } from "./timeline.service";
import { withNamesAndAges } from "../entities/entity-moments";
import {
  calendarLabels,
  EraShiftUnit,
  roundCustomValue,
  shiftEraYear,
  shiftEventDates,
  TimelineMode,
  timelineMode,
} from "./era-calendar";

@Injectable()
export class ErasService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private config: AppConfig,
  ) {}

  async create(projectId: string, dto: CreateEraDto, audit?: AuditContext) {
    assertRange(dto.startDate, dto.endDate);
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const slug = await generateUniqueSlug(tx, "era", dto.name, projectId);

      const created = await tx.era.create({
        data: {
          projectId,
          name: dto.name,
          slug,
          description: dto.description,
          color: dto.color,
          startDate: dto.startDate,
          endDate: dto.endDate,
          sortOrder: dto.sortOrder ?? 0,
          secret: secretFlag(this.config, dto.secret),
        },
      });

      await writeKnowledge(tx, projectId, "era", created.id, dto.knowledge);

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Era",
        targetId: created.id,
      });

      return created;
    });
  }

  /** The eras the reader may see, counting the events they may see. */
  async findAllByProject(projectId: string, reader: Visibility) {
    return this.prisma.era.findMany({
      where: { projectId, ...reader.where.era() },
      orderBy: { sortOrder: "asc" },
      include: this.listInclude(reader),
    });
  }

  private listInclude(reader: Visibility) {
    return {
      _count: {
        select: { timelineEvents: { where: reader.where.event() } },
      },
      // Lore articles about the era, listed with it on the timeline.
      loreArticles: {
        orderBy: { title: "asc" as const },
        select: { id: true, title: true, slug: true },
      },
    };
  }

  async findBySlug(projectId: string, slug: string, db: Tx = this.prisma) {
    const era = await db.era.findUnique({
      where: { projectId_slug: { projectId, slug } },
      include: {
        timelineEvents: {
          orderBy: { dateValue: "asc" },
          select: { id: true, name: true, dateValue: true, date: true },
        },
      },
    });
    if (!era) throw new NotFoundException("Era not found");
    return era;
  }

  async update(
    projectId: string,
    slug: string,
    dto: UpdateEraDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const era = await this.findBySlug(projectId, slug, tx);
      const before = await ledger.capture(projectId, "Era", era.id, "update");
      await assertAsExpected(dto.expected, () =>
        tx.era.findUniqueOrThrow({
          where: { id: era.id },
          include: this.listInclude(Visibility.all()),
        }),
      );
      assertRange(dto.startDate ?? era.startDate, dto.endDate ?? era.endDate);

      let newSlug = slug;
      if (dto.name && dto.name !== era.name) {
        newSlug = await generateUniqueSlug(tx, "era", dto.name, projectId);
      }

      const updated = await tx.era.update({
        where: { id: era.id },
        data: {
          ...(dto.name !== undefined && { name: dto.name, slug: newSlug }),
          ...(dto.description !== undefined && {
            description: dto.description,
          }),
          ...(dto.color !== undefined && { color: dto.color }),
          ...(dto.startDate !== undefined && { startDate: dto.startDate }),
          ...(dto.endDate !== undefined && { endDate: dto.endDate }),
          ...(dto.sortOrder !== undefined && { sortOrder: dto.sortOrder }),
          ...(dto.secret !== undefined && {
            secret: secretFlag(this.config, dto.secret),
          }),
        },
      });

      await writeKnowledge(tx, projectId, "era", updated.id, dto.knowledge);

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Era",
        targetId: updated.id,
        before,
      });

      return updated;
    });
  }

  async delete(projectId: string, slug: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const era = await this.findBySlug(projectId, slug, tx);
      // The delete clears these events' era, so lock them first, before the
      // era (see compareLockOrder). An event that joins the era meanwhile
      // waits on the era's lock and then finds the era gone.
      for (const event of [...era.timelineEvents].sort((a, b) =>
        compareLockOrder(
          { targetModel: "TimelineEvent", targetId: a.id },
          { targetModel: "TimelineEvent", targetId: b.id },
        ),
      )) {
        await lockRecord(tx, {
          projectId,
          model: "TimelineEvent",
          targetId: event.id,
        });
      }
      const before = await ledger.capture(projectId, "Era", era.id, "delete");

      await tx.era.delete({ where: { id: era.id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Era",
        targetId: era.id,
        before,
      });
    });
  }

  /**
   * Moves an era and every event in it by the same amount, as one operation:
   * undoing the era's entry moves them all back. Events with no position on
   * the project's calendar (see shiftEventDates) keep their dates. Returns the
   * moved era, the events in it, and the era's history entry, which opens the
   * operation (null without an audit context).
   */
  async shift(
    projectId: string,
    slug: string,
    dto: ShiftEraDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const project = await tx.project.findUniqueOrThrow({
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
      const mode = timelineMode(project.timelineMode);
      assertShiftUnit(mode, dto);

      const era = await this.findBySlug(projectId, slug, tx);
      // Events are locked before their era (see compareLockOrder).
      const eventsBefore = new Map<string, RecordSnapshot | null>();
      const eventIds = era.timelineEvents
        .map((e) => ({ targetModel: "TimelineEvent", targetId: e.id }))
        .sort(compareLockOrder)
        .map((ref) => ref.targetId);
      for (const id of eventIds) {
        eventsBefore.set(
          id,
          await ledger.capture(projectId, "TimelineEvent", id, "update"),
        );
      }
      const eraBefore = await ledger.capture(
        projectId,
        "Era",
        era.id,
        "update",
      );

      const [current, events] = await Promise.all([
        tx.era.findUniqueOrThrow({ where: { id: era.id } }),
        tx.timelineEvent.findMany({
          where: { eraId: era.id },
          select: {
            id: true,
            date: true,
            endDate: true,
            dateValue: true,
            endDateValue: true,
          },
        }),
      ]);
      if (
        events.length !== eventsBefore.size ||
        events.some((event) => !eventsBefore.has(event.id))
      ) {
        throw new ConflictException(
          "Events joined or left this era while it was being moved. Try again.",
        );
      }

      const shiftBound = (value: number) =>
        dto.unit === "value"
          ? roundCustomValue(value + dto.amount)
          : shiftEraYear(value, dto.amount, dto.unit);
      const moved = await tx.era.update({
        where: { id: era.id },
        data: {
          startDate: shiftBound(current.startDate),
          endDate: shiftBound(current.endDate),
        },
      });
      const operationId = await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Era",
        targetId: era.id,
        before: eraBefore,
        opensOperation: true,
      });

      for (const event of events) {
        const dates = shiftEventDates(
          event,
          dto.amount,
          dto.unit,
          calendarLabels(project),
        );
        if (!dates) continue;
        await tx.timelineEvent.update({ where: { id: event.id }, data: dates });
        await ledger.record({
          projectId,
          operation: "UPDATE",
          model: "TimelineEvent",
          targetId: event.id,
          before: eventsBefore.get(event.id),
          operationId,
        });
      }

      return {
        era: moved,
        events: await withNamesAndAges(
          tx,
          projectId,
          await tx.timelineEvent.findMany({
            where: { eraId: era.id },
            orderBy: { sortOrder: "asc" },
            include: timelineEventInclude,
          }),
          { includeSecret: true },
        ),
        historyEntryId: ledger.entryIdFor("Era", era.id) ?? null,
      };
    });
  }
}

function assertRange(startDate: number, endDate: number): void {
  if (endDate < startDate) {
    throw new BadRequestException("An era can't end before it starts.");
  }
}

function assertShiftUnit(mode: TimelineMode, dto: ShiftEraDto): void {
  const calendarUnits: EraShiftUnit[] = ["year", "month", "day"];
  if (mode === "custom" && dto.unit !== "value") {
    throw new BadRequestException(
      'This world uses a custom calendar, so eras move by "value".',
    );
  }
  if (mode === "standard" && !calendarUnits.includes(dto.unit)) {
    throw new BadRequestException(
      'This world uses the standard calendar, so eras move by "year", "month", or "day".',
    );
  }
  if (dto.unit !== "value" && !Number.isInteger(dto.amount)) {
    throw new BadRequestException(
      "Move an era by a whole number of years, months, or days.",
    );
  }
}
