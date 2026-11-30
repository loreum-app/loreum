import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { Tx } from "../audit/record-snapshot";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { EntitiesService } from "../entities/entities.service";
import { CreateRelationshipDto } from "./dto/create-relationship.dto";
import { UpdateRelationshipDto } from "./dto/update-relationship.dto";

const entityInclude = {
  sourceEntity: {
    select: {
      id: true,
      name: true,
      slug: true,
      type: true,
    },
  },
  targetEntity: {
    select: {
      id: true,
      name: true,
      slug: true,
      type: true,
    },
  },
};

@Injectable()
export class RelationshipsService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private entitiesService: EntitiesService,
  ) {}

  async create(
    projectId: string,
    dto: CreateRelationshipDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const source = await this.entitiesService.findBySlug(
        projectId,
        dto.sourceEntitySlug,
        tx,
      );
      const target = await this.entitiesService.findBySlug(
        projectId,
        dto.targetEntitySlug,
        tx,
      );

      const created = await tx.relationship.create({
        data: {
          projectId,
          sourceEntityId: source.id,
          targetEntityId: target.id,
          label: dto.label,
          description: dto.description,
          ...(dto.metadata && {
            metadata: dto.metadata as Prisma.InputJsonValue,
          }),
          bidirectional: dto.bidirectional ?? false,
        },
        include: entityInclude,
      });

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Relationship",
        targetId: created.id,
      });

      return created;
    });
  }

  async findAllByProject(projectId: string, filters?: { entity?: string }) {
    const where: Record<string, unknown> = { projectId };

    if (filters?.entity) {
      where.OR = [
        { sourceEntity: { slug: filters.entity } },
        { targetEntity: { slug: filters.entity } },
      ];
    }

    return this.prisma.relationship.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: entityInclude,
    });
  }

  async findById(projectId: string, id: string, db: Tx = this.prisma) {
    const relationship = await db.relationship.findFirst({
      where: { id, projectId },
      include: entityInclude,
    });

    if (!relationship) {
      throw new NotFoundException("Relationship not found");
    }

    return relationship;
  }

  async update(
    projectId: string,
    id: string,
    dto: UpdateRelationshipDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const relationship = await this.findById(projectId, id, tx);
      const before = await ledger.capture(
        projectId,
        "Relationship",
        relationship.id,
        "update",
      );

      const data: Prisma.RelationshipUpdateInput = {};
      if (dto.label !== undefined) data.label = dto.label;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.bidirectional !== undefined)
        data.bidirectional = dto.bidirectional;
      if (dto.metadata !== undefined)
        data.metadata = dto.metadata as Prisma.InputJsonValue;

      const updated = await tx.relationship.update({
        where: { id: relationship.id },
        data,
        include: entityInclude,
      });

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Relationship",
        targetId: updated.id,
        before,
      });

      return updated;
    });
  }

  async delete(projectId: string, id: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const relationship = await this.findById(projectId, id, tx);
      const before = await ledger.capture(
        projectId,
        "Relationship",
        relationship.id,
        "delete",
      );

      await tx.relationship.delete({ where: { id: relationship.id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Relationship",
        targetId: relationship.id,
        before,
      });
    });
  }
}
