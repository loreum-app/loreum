import { BadRequestException, Injectable } from "@nestjs/common";
import { EntityType, Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import type { BuiltInEntityType } from "@loreum/types";
import { AppConfig } from "../config/app.config";
import { speciesFieldInUse } from "../entities/species-link";
import { nameFields } from "../projects/export/field-export-names";
import type { Visibility } from "../world-access/visibility";
import { BUILT_IN_TYPE_PLURALS } from "../common/utils/built-in-entity-type";
import {
  fieldsForKinds,
  FieldDefinition,
  fieldSchemaJson,
  prepareFieldSchema,
  prepareKinds,
  readFieldSchema,
} from "./field-schema";

@Injectable()
export class EntityFieldSchemasService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private config: AppConfig,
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

  /** Replaces a type's custom fields, keeping its kinds. */
  upsertSchema(
    projectId: string,
    entityType: EntityType,
    fieldSchema: FieldDefinition[],
    audit?: AuditContext,
  ) {
    return this.saveSchema(projectId, entityType, { fieldSchema }, audit);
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
   * A built-in type's kinds and custom fields as a reader gets them. A
   * restricted reader gets only the kinds of records they may see, and no
   * field of another kind (see fieldsForKinds).
   */
  async shownTo(
    projectId: string,
    entityType: EntityType,
    reader: Visibility,
  ): Promise<{ kinds: string[]; fieldSchema: FieldDefinition[] }> {
    const [kinds, fieldSchema] = await Promise.all([
      this.getKinds(projectId, entityType),
      this.getSchema(projectId, entityType),
    ]);
    if (!reader.restricted) return { kinds, fieldSchema };
    const inUse = await this.prisma.entity.findMany({
      where: {
        projectId,
        type: entityType,
        kind: { in: kinds },
        ...reader.where.entity(),
      },
      distinct: ["kind"],
      select: { kind: true },
    });
    const shown = new Set(inUse.map((entity) => entity.kind));
    return {
      kinds: kinds.filter((kind) => shown.has(kind)),
      fieldSchema: fieldsForKinds(fieldSchema, shown),
    };
  }

  /**
   * Whether the public wiki shows the type's sheet fields and calculated
   * values. A type whose fields were never saved counts as on.
   */
  async getShowSheetOnWiki(
    projectId: string,
    entityType: EntityType,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const schema = await db.entityFieldSchema.findUnique({
      where: { projectId_entityType: { projectId, entityType } },
      select: { showSheetOnWiki: true },
    });
    return schema?.showSheetOnWiki ?? true;
  }

  /** Replaces a type's kinds, keeping its fields. */
  async setKinds(
    projectId: string,
    entityType: EntityType,
    kinds: string[],
    audit?: AuditContext,
  ): Promise<string[]> {
    const saved = await this.saveSchema(
      projectId,
      entityType,
      { kinds },
      audit,
    );
    return saved.kinds;
  }

  /**
   * Replaces a type's fields, its kinds, its wiki switch, or several of
   * them, as one change with one history entry. The result is checked as a
   * whole: every field's kind is one of the final kinds, and a kind that is
   * removed is not still used by an entity or a field. Nothing is saved when
   * a check fails. A change of the wiki switch alone leaves the stored fields
   * and kinds as they are, unchecked: a formula that a deleted type broke
   * must not stop a GM from hiding the sheet.
   */
  async saveSchema(
    projectId: string,
    entityType: EntityType,
    change: {
      fieldSchema?: FieldDefinition[];
      kinds?: string[];
      showSheetOnWiki?: boolean;
    },
    audit?: AuditContext,
  ) {
    const finalKindsIn =
      change.kinds === undefined ? undefined : prepareKinds(change.kinds);
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(
        projectId,
        "EntityFieldSchema",
        entityType,
        "update",
      );
      const [storedFields, storedKinds] = await Promise.all([
        this.getSchema(projectId, entityType, tx),
        this.getKinds(projectId, entityType, tx),
      ]);
      const kinds = finalKindsIn ?? storedKinds;
      const fields = change.fieldSchema ?? storedFields;

      const removed = storedKinds.filter((kind) => !kinds.includes(kind));
      if (removed.length) {
        const inUse = await tx.entity.groupBy({
          by: ["kind"],
          where: { projectId, type: entityType, kind: { in: removed } },
          _count: { _all: true },
        });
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
      const switchOnly =
        change.fieldSchema === undefined && change.kinds === undefined;
      const prepared = switchOnly
        ? storedFields
        : await prepareFieldSchema(
            tx,
            projectId,
            fields,
            storedFields,
            kinds,
            {
              entityTypeId: entityType,
              name:
                BUILT_IN_TYPE_PLURALS[entityType as BuiltInEntityType] ??
                entityType,
            },
            this.config.quests.enabled,
          );
      if (entityType === "CHARACTER") {
        const inUse = await speciesFieldInUse(
          tx,
          projectId,
          storedFields,
          prepared,
        );
        if (inUse) {
          throw new BadRequestException(
            `The "${inUse.label}" field can't be removed or changed to another type while ${inUse.characters} to a species with it. Clear their species first.`,
          );
        }
      }
      const value = fieldSchemaJson(prepared);
      if (!switchOnly) await nameFields(tx, projectId, entityType);
      const saved = await tx.entityFieldSchema.upsert({
        where: { projectId_entityType: { projectId, entityType } },
        create: {
          projectId,
          entityType,
          fieldSchema: value,
          kinds,
          showSheetOnWiki: change.showSheetOnWiki,
        },
        update: {
          ...(switchOnly ? {} : { fieldSchema: value, kinds }),
          showSheetOnWiki: change.showSheetOnWiki,
        },
      });
      if (!switchOnly) await nameFields(tx, projectId, entityType);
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
