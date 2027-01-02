import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { isWithinTimeline, TIMELINE_LIMIT } from "@loreum/references";
import { PrismaService } from "../prisma/prisma.service";
import { inRewriteBatches } from "../prisma/batches";
import { updateRows } from "../prisma/update-rows";
import { secretFlag } from "../world-access/record-secrets";
import { writeKnowledge } from "../knowledge/knowledge-writes";
import { AppConfig } from "../config/app.config";
import { Visibility } from "../world-access/visibility";
import { assertAsExpected } from "../audit/expected-values";
import {
  AuditLedgerService,
  compareLockOrder,
} from "../audit/audit-ledger.service";
import { lockRecords, Tx } from "../audit/record-snapshot";
import { AuditContext } from "../audit/audit.types";
import { CreateEraDto } from "./dto/create-era.dto";
import { UpdateEraDto } from "./dto/update-era.dto";
import { ShiftEraDto } from "./dto/shift-era.dto";
import { generateUniqueSlug } from "../common/utils/slug";
import { timelineEventInclude } from "./timeline.service";
import { withNamesAndAges } from "../entities/entity-moments";
import {
  eraBoundOf,
  eventDatesSelect,
  shiftEraBound,
  shiftEventDates,
  withShownBounds,
  type StatusCalendar,
} from "./era-calendar";
import { requiredDate } from "./requested-date";
import {
  calendarForWrite,
  loadStatusCalendar,
} from "../entities/entity-statuses";

@Injectable()
export class ErasService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private config: AppConfig,
  ) {}

  async create(projectId: string, dto: CreateEraDto, audit?: AuditContext) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const slug = await generateUniqueSlug(tx, "era", dto.name, projectId);
      const calendar = await calendarForWrite(tx, projectId);
      const bounds = eraBounds(dto, null, calendar);

      const created = await tx.era.create({
        data: {
          projectId,
          name: dto.name,
          slug,
          description: dto.description,
          color: dto.color,
          ...bounds,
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

      return withShownBounds(created, calendar);
    });
  }

  /** The eras the reader may see, counting the events they may see. */
  async findAllByProject(projectId: string, reader: Visibility) {
    const [calendar, eras] = await Promise.all([
      loadStatusCalendar(this.prisma, projectId),
      this.prisma.era.findMany({
        where: { projectId, ...reader.where.era() },
        orderBy: { sortOrder: "asc" },
        include: this.listInclude(reader),
      }),
    ]);
    return eras.map((era) => withShownBounds(era, calendar));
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
          select: {
            id: true,
            name: true,
            date: true,
            dateValue: true,
            dateWritten: true,
          },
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
      const calendar = await calendarForWrite(tx, projectId);
      await assertAsExpected(dto.expected, async () =>
        withShownBounds(
          await tx.era.findUniqueOrThrow({
            where: { id: era.id },
            include: this.listInclude(Visibility.all()),
          }),
          calendar,
        ),
      );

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
          ...eraBounds(dto, era, calendar),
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

      return withShownBounds(updated, calendar);
    });
  }

  async delete(projectId: string, slug: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const era = await this.findBySlug(projectId, slug, tx);
      // The delete clears these events' era, so lock them first, before the
      // era (see compareLockOrder). An event that joins the era meanwhile
      // waits on the era's lock and then finds the era gone.
      await lockRecords(
        tx,
        era.timelineEvents
          .map((event) => ({
            projectId,
            model: "TimelineEvent" as const,
            targetId: event.id,
          }))
          .sort((a, b) =>
            compareLockOrder(
              { targetModel: a.model, targetId: a.targetId },
              { targetModel: b.model, targetId: b.targetId },
            ),
          ),
      );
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
   * the project's calendar, and events whose dates aren't exact enough for the
   * unit (see shiftEventDates), keep their dates. Returns the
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
      const calendar = await calendarForWrite(tx, projectId);
      assertShiftUnit(calendar, dto);

      const era = await this.findBySlug(projectId, slug, tx);
      const targets = era.timelineEvents.map((event) => ({
        model: "TimelineEvent" as const,
        targetId: event.id,
      }));
      const [eraBefore, ...snapshots] = await ledger.captureAll(projectId, [
        { model: "Era", targetId: era.id },
        ...targets,
      ]);
      const eventsBefore = new Map(
        targets.map(({ targetId }, index) => [targetId, snapshots[index]!]),
      );

      const [current, events] = await Promise.all([
        tx.era.findUniqueOrThrow({ where: { id: era.id } }),
        tx.timelineEvent.findMany({
          where: { eraId: era.id },
          select: {
            id: true,
            ...eventDatesSelect,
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

      const shiftBound = (position: number, written: string | null) => {
        const moved = shiftEraBound(
          { position, written },
          dto.amount,
          dto.unit,
          calendar,
        );
        if (!moved) {
          throw new BadRequestException(
            "The era can't move that far: the years there have no months or days.",
          );
        }
        if (!isWithinTimeline(moved.position, calendar.mode)) {
          const limit = TIMELINE_LIMIT[calendar.mode];
          throw new BadRequestException(
            `The era can't move that far: it must start and end between -${limit} and ${limit}.`,
          );
        }
        return moved;
      };
      const start = shiftBound(current.startDate, current.startWritten);
      const end = shiftBound(current.endDate, current.endWritten);
      const moved = await tx.era.update({
        where: { id: era.id },
        data: {
          startDate: start.position,
          startWritten: start.written,
          endDate: end.position,
          endWritten: end.written,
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

      const moves = events.flatMap(({ id, ...event }) => {
        const dates = shiftEventDates(event, dto.amount, dto.unit, calendar);
        return dates ? [{ key: id, values: { ...dates } }] : [];
      });
      await updateRows(
        tx,
        { table: "timeline_events", keyColumn: "id", hasUpdatedAt: false },
        moves,
      );
      for (const batch of inRewriteBatches(moves)) {
        await ledger.recordAll({
          projectId,
          targets: batch.map(({ key }) => ({
            model: "TimelineEvent",
            targetId: key,
          })),
          before: batch.map(({ key }) => eventsBefore.get(key) ?? null),
          operationId,
        });
      }

      return {
        era: withShownBounds(moved, calendar),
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

interface EraBounds {
  startDate: number;
  startWritten: string | null;
  endDate: number;
  endWritten: string | null;
}

/**
 * The bounds of an era after a request. What the author wrote decides where a
 * bound is; a number alone is a plain one, except the number the bound
 * already has, which leaves what was written.
 */
function eraBounds(
  sent: { [Side in keyof EraBounds]?: EraBounds[Side] | null },
  stored: EraBounds | null,
  calendar: StatusCalendar,
): EraBounds {
  const boundOf = (side: "start" | "end") => {
    const written = sent[`${side}Written`];
    if (typeof written === "string") {
      return eraBoundOf(
        requiredDate(written, calendar, `The era's ${side}`),
        calendar,
      );
    }
    const position = sent[`${side}Date`] ?? stored?.[`${side}Date`];
    if (position === undefined) {
      throw new BadRequestException(
        `An era needs ${side}Date or ${side}Written.`,
      );
    }
    const isKept =
      written === undefined && position === stored?.[`${side}Date`];
    return {
      position,
      written: isKept ? stored![`${side}Written`] : null,
    };
  };
  const start = boundOf("start");
  const end = boundOf("end");
  for (const [side, { position }] of [
    ["start", start],
    ["end", end],
  ] as const) {
    // Eras stored before this limit can keep the bound they have.
    if (
      position !== stored?.[`${side}Date`] &&
      !isWithinTimeline(position, calendar.mode)
    ) {
      const limit = TIMELINE_LIMIT[calendar.mode];
      throw new BadRequestException(
        `The era's ${side} must be between -${limit} and ${limit}.`,
      );
    }
  }
  if (end.position < start.position) {
    throw new BadRequestException("An era can't end before it starts.");
  }
  return {
    startDate: start.position,
    startWritten: start.written,
    endDate: end.position,
    endWritten: end.written,
  };
}

function assertShiftUnit(
  { mode, months }: StatusCalendar,
  { unit, amount }: ShiftEraDto,
): void {
  if (mode === "custom" && !months && unit !== "value") {
    throw new BadRequestException(
      'This world uses a custom calendar, so eras move by "value".',
    );
  }
  if (mode === "standard" && unit === "value") {
    throw new BadRequestException(
      'This world uses the standard calendar, so eras move by "year", "month", or "day".',
    );
  }
  if ((unit !== "value" || months) && !Number.isInteger(amount)) {
    throw new BadRequestException(
      "Move an era by a whole number of years, months, or days.",
    );
  }
}
