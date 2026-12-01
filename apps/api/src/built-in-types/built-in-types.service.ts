import { Injectable } from "@nestjs/common";
import type { BuiltInEntityType, BuiltInTypeAppearance } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { Tx } from "../audit/record-snapshot";
import { BUILT_IN_ENTITY_TYPES } from "../common/utils/built-in-entity-type";

/**
 * The look of a project's built-in entity types (CHARACTER, LOCATION, and
 * ORGANIZATION), stored one row per type that has been customized. A type
 * without a row, or with a null color, has the default look.
 */
@Injectable()
export class BuiltInTypesService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
  ) {}

  /** Every built-in type, in the app's order, with its chosen color or null. */
  async findAll(
    projectId: string,
    db: Tx = this.prisma,
  ): Promise<BuiltInTypeAppearance[]> {
    const rows = await db.builtInTypeAppearance.findMany({
      where: { projectId },
      select: { entityType: true, color: true },
    });
    const colors = new Map(rows.map((row) => [row.entityType, row.color]));
    return BUILT_IN_ENTITY_TYPES.map((entityType) => ({
      entityType,
      color: colors.get(entityType) ?? null,
    }));
  }

  /**
   * Sets a built-in type's color, or restores the default look with null.
   * The change is recorded in the history and can be undone. Writing the
   * color the type already has changes nothing and records nothing.
   */
  async setColor(
    projectId: string,
    entityType: BuiltInEntityType,
    color: string | null,
    audit?: AuditContext,
  ): Promise<BuiltInTypeAppearance> {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(
        projectId,
        "BuiltInTypeAppearance",
        entityType,
        "update",
      );
      const stored = await tx.builtInTypeAppearance.findUnique({
        where: { projectId_entityType: { projectId, entityType } },
        select: { color: true },
      });
      if ((stored?.color ?? null) === color) return { entityType, color };

      await tx.builtInTypeAppearance.upsert({
        where: { projectId_entityType: { projectId, entityType } },
        create: { projectId, entityType, color },
        update: { color },
      });
      await ledger.record({
        projectId,
        operation: stored ? "UPDATE" : "CREATE",
        model: "BuiltInTypeAppearance",
        targetId: entityType,
        before,
      });
      return { entityType, color };
    });
  }
}
