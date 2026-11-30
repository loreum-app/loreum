import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { Tx } from "../audit/record-snapshot";
import { AuditContext } from "../audit/audit.types";
import { CreateEraDto } from "./dto/create-era.dto";
import { UpdateEraDto } from "./dto/update-era.dto";
import { generateUniqueSlug } from "../common/utils/slug";

@Injectable()
export class ErasService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
  ) {}

  async create(projectId: string, dto: CreateEraDto, audit?: AuditContext) {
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
        },
      });

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Era",
        targetId: created.id,
      });

      return created;
    });
  }

  async findAllByProject(projectId: string) {
    return this.prisma.era.findMany({
      where: { projectId },
      orderBy: { sortOrder: "asc" },
      include: {
        _count: { select: { timelineEvents: true } },
      },
    });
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
        },
      });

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
}
