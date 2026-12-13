import { BadRequestException, Injectable } from "@nestjs/common";
import { EntityType, Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import {
  FieldDefinition,
  prepareFieldSchema,
  prepareKinds,
  readFieldSchema,
} from "./field-schema";

@Injectable()
export class EntityFieldSchemasService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
  ) {}

  async getSchema(
    projectId: string,
    entityType: EntityType,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<FieldDefinition[]> {
    const schema = await db.entityFieldSchema.findUnique({
      where: { projectId_entityType: { projectId, entityType } },
    });
    return readFieldSchema(schema?.fieldSchema);
  }

  async upsertSchema(
    projectId: string,
    entityType: EntityType,
    fieldSchema: FieldDefinition[],
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(
        projectId,
        "EntityFieldSchema",
        entityType,
        "update",
      );
      const stored = await this.getSchema(projectId, entityType, tx);
      const prepared = await prepareFieldSchema(
        tx,
        projectId,
        fieldSchema,
        stored,
        await this.getKinds(projectId, entityType, tx),
      );
      const value: Prisma.InputJsonValue = prepared.map((f) => ({ ...f }));
      const saved = await tx.entityFieldSchema.upsert({
        where: { projectId_entityType: { projectId, entityType } },
        create: { projectId, entityType, fieldSchema: value },
        update: { fieldSchema: value },
      });
      await ledger.record({
        projectId,
        operation: before ? "UPDATE" : "CREATE",
        model: "EntityFieldSchema",
        targetId: entityType,
        before,
      });
      return saved;
    });
  }

  /** The kinds the world defines for a built-in type, in order. */
  async getKinds(
    projectId: string,
    entityType: EntityType,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<string[]> {
    const schema = await db.entityFieldSchema.findUnique({
      where: { projectId_entityType: { projectId, entityType } },
      select: { kinds: true },
    });
    return schema?.kinds ?? [];
  }

  /**
   * Replaces a type's kinds. A kind that entities or fields still use can't
   * be removed: the response names them, so the caller can move them first.
   */
  async setKinds(
    projectId: string,
    entityType: EntityType,
    kinds: string[],
    audit?: AuditContext,
  ): Promise<string[]> {
    const prepared = prepareKinds(kinds);
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(
        projectId,
        "EntityFieldSchema",
        entityType,
        "update",
      );
      const removed = (await this.getKinds(projectId, entityType, tx)).filter(
        (kind) => !prepared.includes(kind),
      );
      if (removed.length) {
        const [inUse, fields] = await Promise.all([
          tx.entity.groupBy({
            by: ["kind"],
            where: { projectId, type: entityType, kind: { in: removed } },
            _count: { _all: true },
          }),
          this.getSchema(projectId, entityType, tx),
        ]);
        const problems = [
          ...inUse.map(
            (row) =>
              `${row._count._all} ${row._count._all === 1 ? "entity is" : "entities are"} of the kind "${row.kind}"`,
          ),
          ...fields
            .filter((f) => f.kind !== undefined && removed.includes(f.kind))
            .map((f) => `the field "${f.label}" belongs to "${f.kind}"`),
        ];
        if (problems.length) {
          throw new BadRequestException(
            `A kind in use can't be removed: ${problems.join("; ")}. Change them first.`,
          );
        }
      }
      await tx.entityFieldSchema.upsert({
        where: { projectId_entityType: { projectId, entityType } },
        create: { projectId, entityType, kinds: prepared },
        update: { kinds: prepared },
      });
      await ledger.record({
        projectId,
        operation: before ? "UPDATE" : "CREATE",
        model: "EntityFieldSchema",
        targetId: entityType,
        before,
      });
      return prepared;
    });
  }
}
