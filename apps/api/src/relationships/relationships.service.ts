import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { Tx } from "../audit/record-snapshot";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { EntitiesService } from "../entities/entities.service";
import { CreateRelationshipDto } from "./dto/create-relationship.dto";
import { UpdateRelationshipDto } from "./dto/update-relationship.dto";
import { loadStatusCalendar } from "../entities/entity-statuses";
import {
  loadRelationships,
  relationshipInclude,
  relationshipView,
} from "./relationship-view";
import { prepareBounds, prepareLabels } from "./relationship-writes";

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

      const { label, targetLabel } = prepareLabels(dto);
      const bounds = await prepareBounds(tx, projectId, label, dto, null);

      const created = await tx.relationship.create({
        data: {
          projectId,
          sourceEntityId: source.id,
          targetEntityId: target.id,
          kind: dto.kind ?? "general",
          label,
          targetLabel,
          description: dto.description,
          ...(dto.metadata && {
            metadata: dto.metadata as Prisma.InputJsonValue,
          }),
          ...bounds.columns,
        },
        include: relationshipInclude,
      });

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Relationship",
        targetId: created.id,
      });

      return relationshipView(created, await loadStatusCalendar(tx, projectId));
    });
  }

  async findAllByProject(projectId: string, filters?: { entity?: string }) {
    return loadRelationships(this.prisma, projectId, filters);
  }

  async findById(projectId: string, id: string, db: Tx = this.prisma) {
    const [relationship] = await loadRelationships(db, projectId, { id });
    if (!relationship) {
      throw new NotFoundException("Relationship not found");
    }
    return relationship;
  }

  private async findRowById(projectId: string, id: string, db: Tx) {
    const row = await db.relationship.findFirst({
      where: { id, projectId },
      include: relationshipInclude,
    });
    if (!row) {
      throw new NotFoundException("Relationship not found");
    }
    return row;
  }

  async update(
    projectId: string,
    id: string,
    dto: UpdateRelationshipDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const relationship = await this.findRowById(projectId, id, tx);
      const before = await ledger.capture(
        projectId,
        "Relationship",
        relationship.id,
        "update",
      );

      const labels = prepareLabels(dto, relationship);
      const bounds = await prepareBounds(
        tx,
        projectId,
        labels.label,
        dto,
        relationship,
      );
      const data: Prisma.RelationshipUncheckedUpdateInput = {
        ...labels,
        ...bounds.columns,
      };
      if (dto.kind !== undefined) data.kind = dto.kind;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.metadata !== undefined)
        data.metadata = dto.metadata as Prisma.InputJsonValue;

      const updated = await tx.relationship.update({
        where: { id: relationship.id },
        data,
        include: relationshipInclude,
      });

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Relationship",
        targetId: updated.id,
        before,
      });

      return relationshipView(updated, await loadStatusCalendar(tx, projectId));
    });
  }

  async delete(projectId: string, id: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const relationship = await this.findRowById(projectId, id, tx);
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
