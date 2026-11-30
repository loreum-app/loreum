import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { Tx } from "../audit/record-snapshot";
import { CreateTagDto } from "./dto/create-tag.dto";
import { UpdateTagDto } from "./dto/update-tag.dto";

@Injectable()
export class TagsService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
  ) {}

  async create(projectId: string, dto: CreateTagDto, audit?: AuditContext) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const tag = await tx.tag.create({
        data: { projectId, name: dto.name, color: dto.color },
      });
      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Tag",
        targetId: tag.id,
      });
      return tag;
    });
  }

  async findAllByProject(projectId: string) {
    return this.prisma.tag.findMany({
      where: { projectId },
      orderBy: { name: "asc" },
    });
  }

  async findByName(projectId: string, name: string, db: Tx = this.prisma) {
    const tag = await db.tag.findUnique({
      where: { projectId_name: { projectId, name } },
    });

    if (!tag) {
      throw new NotFoundException("Tag not found");
    }

    return tag;
  }

  async update(
    projectId: string,
    name: string,
    dto: UpdateTagDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const tag = await this.findByName(projectId, name, tx);
      const before = await ledger.capture(projectId, "Tag", tag.id, "update");

      const data: Record<string, unknown> = {};
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.color !== undefined) data.color = dto.color;

      const updated = await tx.tag.update({ where: { id: tag.id }, data });

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Tag",
        targetId: tag.id,
        before,
      });
      return updated;
    });
  }

  async delete(projectId: string, name: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const tag = await this.findByName(projectId, name, tx);
      const before = await ledger.capture(projectId, "Tag", tag.id, "delete");

      await tx.tag.delete({ where: { id: tag.id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Tag",
        targetId: tag.id,
        before,
      });
    });
  }
}
