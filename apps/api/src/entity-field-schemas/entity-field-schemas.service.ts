import { Injectable } from "@nestjs/common";
import { EntityType, Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import {
  assertValidFieldSchema,
  FieldDefinition,
  normalizeFieldSchema,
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
    const value: Prisma.InputJsonValue = normalizeFieldSchema(fieldSchema).map(
      (f) => ({ ...f }),
    );

    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(
        projectId,
        "EntityFieldSchema",
        entityType,
        "update",
      );
      const stored = await this.getSchema(projectId, entityType, tx);
      assertValidFieldSchema(fieldSchema, new Set(stored.map((f) => f.key)));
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
}
