import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { Visibility } from "../world-access/visibility";
import type { Prisma } from "../../generated/prisma/client";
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
      await this.assertNameFree(tx, projectId, dto.name);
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

  /**
   * The world's tags the reader may see: for a restricted reader, a tag
   * that only hidden records use is left out, since its name could describe
   * them. An unused tag says nothing about any record.
   */
  async findAllByProject(projectId: string, reader: Visibility) {
    return this.prisma.tag.findMany({
      where: { projectId, ...shownTagWhere(reader) },
      orderBy: { name: "asc" },
    });
  }

  async findByName(
    projectId: string,
    name: string,
    reader: Visibility = Visibility.all(),
    db: Tx = this.prisma,
  ) {
    const tag = await db.tag.findFirst({
      where: { projectId, name, ...shownTagWhere(reader) },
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
      const tag = await this.findByName(projectId, name, Visibility.all(), tx);
      const before = await ledger.capture(projectId, "Tag", tag.id, "update");
      if (dto.name !== undefined && dto.name !== tag.name) {
        await this.assertNameFree(tx, projectId, dto.name);
      }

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

  /**
   * Checked before writing so a taken name is a clear conflict, and so a
   * caller's surrounding transaction is not aborted by a unique violation.
   * A concurrent create can still win the race; the unique index stops it.
   */
  private async assertNameFree(db: Tx, projectId: string, name: string) {
    const clash = await db.tag.findUnique({
      where: { projectId_name: { projectId, name } },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictException(`A tag called "${name}" already exists.`);
    }
  }

  async delete(projectId: string, name: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const tag = await this.findByName(projectId, name, Visibility.all(), tx);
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

/** Tags a reader may see; see TagsService.findAllByProject. */
export function shownTagWhere(reader: Visibility): Prisma.TagWhereInput {
  if (!reader.restricted) return {};
  return {
    OR: [
      { entityTags: { none: {} }, loreArticleTags: { none: {} } },
      { entityTags: { some: { entity: reader.where.entity() } } },
      { loreArticleTags: { some: { loreArticle: reader.where.lore() } } },
    ],
  };
}
