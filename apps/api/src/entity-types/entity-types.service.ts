import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { ReadyMadeType } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { Visibility } from "../world-access/visibility";
import {
  AuditLedgerService,
  compareLockOrder,
} from "../audit/audit-ledger.service";
import {
  absorbCascade,
  captureRecord,
  lockRecord,
  Tx,
} from "../audit/record-snapshot";
import { AuditContext } from "../audit/audit.types";
import { CreateEntityTypeDto } from "./dto/create-entity-type.dto";
import { UpdateEntityTypeDto } from "./dto/update-entity-type.dto";
import { AppConfig } from "../config/app.config";
import { nameFields } from "../projects/export/field-export-names";
import { slugify } from "../common/utils/slug";
import {
  fieldSchemaJson,
  prepareFieldSchema,
  readFieldSchema,
} from "../entity-field-schemas/field-schema";

/** Set by templates and ReadyMadeService; clients can't send it. */
interface ReadyMadeMark {
  readyMade?: ReadyMadeType;
}

@Injectable()
export class EntityTypesService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private config: AppConfig,
  ) {}

  async create(
    projectId: string,
    dto: CreateEntityTypeDto & ReadyMadeMark,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const slug = await this.generateUniqueSlug(tx, projectId, dto.name);

      const created = await tx.itemType.create({
        data: {
          projectId,
          name: dto.name,
          slug,
          description: dto.description?.trim() || null,
          icon: dto.icon,
          color: dto.color,
          showSheetOnWiki: dto.showSheetOnWiki,
          actsAsCharacter: dto.actsAsCharacter,
          readyMade: dto.readyMade,
          fieldSchema: fieldSchemaJson(
            await prepareFieldSchema(
              tx,
              projectId,
              dto.fieldSchema ?? [],
              [],
              [],
              undefined,
              this.config.quests.enabled,
            ),
          ),
        },
      });

      await nameFields(tx, projectId, created.id);
      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "ItemType",
        targetId: created.id,
      });

      return created;
    });
  }

  /** The world's custom types, counting the items the reader may see. */
  async findAllByProject(projectId: string, reader: Visibility) {
    return this.prisma.itemType.findMany({
      where: { projectId },
      orderBy: { name: "asc" },
      include: itemCount(reader),
    });
  }

  async findBySlug(
    projectId: string,
    slug: string,
    reader: Visibility,
    db: Tx = this.prisma,
  ) {
    const itemType = await db.itemType.findUnique({
      where: { projectId_slug: { projectId, slug } },
      include: itemCount(reader),
    });

    if (!itemType) {
      throw new NotFoundException("Item type not found");
    }

    return itemType;
  }

  async update(
    projectId: string,
    slug: string,
    dto: UpdateEntityTypeDto & ReadyMadeMark,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const itemType = await this.findBySlug(
        projectId,
        slug,
        Visibility.all(),
        tx,
      );
      const before = await ledger.capture(
        projectId,
        "ItemType",
        itemType.id,
        "update",
        { newName: dto.name },
      );

      const data: Record<string, unknown> = {};
      if (dto.description !== undefined)
        data.description = dto.description.trim() || null;
      if (dto.icon !== undefined) data.icon = dto.icon;
      if (dto.color !== undefined) data.color = dto.color;
      if (dto.showSheetOnWiki !== undefined) {
        data.showSheetOnWiki = dto.showSheetOnWiki;
      }
      if (dto.actsAsCharacter !== undefined) {
        data.actsAsCharacter = dto.actsAsCharacter;
      }
      if (dto.readyMade !== undefined) data.readyMade = dto.readyMade;
      if (dto.fieldSchema !== undefined) {
        // Keys and reference targets already stored are kept as they are,
        // as for built-in schemas.
        data.fieldSchema = fieldSchemaJson(
          await prepareFieldSchema(
            tx,
            projectId,
            dto.fieldSchema,
            readFieldSchema(itemType.fieldSchema),
            [],
            { entityTypeId: itemType.id, name: dto.name ?? itemType.name },
            this.config.quests.enabled,
          ),
        );
        await nameFields(tx, projectId, itemType.id);
      }

      if (dto.name !== undefined) {
        data.name = dto.name;
        data.slug = await this.generateUniqueSlug(
          tx,
          projectId,
          dto.name,
          itemType.id,
        );
      }

      const updated = await tx.itemType.update({
        where: { id: itemType.id },
        data,
        include: { _count: { select: { items: true } } },
      });
      if (dto.fieldSchema !== undefined) {
        await nameFields(tx, projectId, itemType.id);
      }

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "ItemType",
        targetId: updated.id,
        before,
      });

      return updated;
    });
  }

  /**
   * How much disappears if this type's entities are deleted along with it.
   * Deleting an ITEM entity cascades to everything that references it, so the
   * caller can show real numbers before asking for confirmation.
   */
  async deletionImpact(projectId: string, slug: string) {
    // Authors only (the route is "read-all"): it counts every item.
    const itemType = await this.findBySlug(projectId, slug, Visibility.all());
    const entityIds = (
      await this.prisma.item.findMany({
        where: { itemTypeId: itemType.id },
        select: { entityId: true },
      })
    ).map((i) => i.entityId);

    if (!entityIds.length) {
      return {
        entities: 0,
        relationships: 0,
        timelineEventLinks: 0,
        loreArticleLinks: 0,
        sceneAppearances: 0,
        tagLinks: 0,
      };
    }

    const [
      relationships,
      timelineEventLinks,
      loreArticleLinks,
      sceneAppearances,
      tagLinks,
    ] = await Promise.all([
      this.prisma.relationship.count({
        where: {
          OR: [
            { sourceEntityId: { in: entityIds } },
            { targetEntityId: { in: entityIds } },
          ],
        },
      }),
      this.prisma.timelineEventEntity.count({
        where: { entityId: { in: entityIds } },
      }),
      this.prisma.loreArticleEntity.count({
        where: { entityId: { in: entityIds } },
      }),
      this.prisma.sceneCharacter.count({
        where: { entityId: { in: entityIds } },
      }),
      this.prisma.entityTag.count({ where: { entityId: { in: entityIds } } }),
    ]);

    return {
      entities: entityIds.length,
      relationships,
      timelineEventLinks,
      loreArticleLinks,
      sceneAppearances,
      tagLinks,
    };
  }

  /**
   * Deleting a type never silently orphans its entities: the UI lists items
   * only by type, so an untyped item is unreachable. A type that still has
   * entities requires an explicit disposition — move them to another type, or
   * delete them along with it.
   */
  async delete(
    projectId: string,
    slug: string,
    disposition?: { entities?: "move" | "delete"; to?: string },
    audit?: AuditContext,
  ) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const itemType = await this.findBySlug(
        projectId,
        slug,
        Visibility.all(),
        tx,
      );
      const before = await ledger.capture(
        projectId,
        "ItemType",
        itemType.id,
        "delete",
      );
      const count = itemType._count.items;
      const mode = count === 0 ? undefined : disposition?.entities;

      if (count > 0 && !mode) {
        throw new ConflictException(
          `"${itemType.name}" still has ${count} ${count === 1 ? "entity" : "entities"}. ` +
            "Move them to another type or delete them along with it.",
        );
      }

      if (mode === "move") {
        if (!disposition?.to) {
          throw new BadRequestException(
            "A destination type slug is required to move the entities.",
          );
        }
        if (disposition.to === slug) {
          throw new BadRequestException(
            "The entities cannot be moved to the type being deleted.",
          );
        }
        const destination = await this.findBySlug(
          projectId,
          disposition.to,
          Visibility.all(),
          tx,
        );
        await tx.item.updateMany({
          where: { itemTypeId: itemType.id },
          data: { itemTypeId: destination.id },
        });
        // Undo moves the items back: they now point at the destination.
        for (const pointer of before?.pointers ?? []) {
          if (pointer.table === "item") pointer.expect = destination.id;
        }
      }

      if (mode === "delete") {
        // Deleting the entities cascades to their relationships, timeline and
        // lore links, tags, and scene appearances; the type goes with them.
        const entityIds = (
          await tx.item.findMany({
            where: { itemTypeId: itemType.id },
            select: { entityId: true },
          })
        )
          .map((i) => i.entityId)
          // In the order every multi-record write locks records, so they
          // rarely deadlock with each other.
          .sort((a, b) =>
            compareLockOrder(
              { targetModel: "Entity", targetId: a },
              { targetModel: "Entity", targetId: b },
            ),
          );

        if (before) {
          before.pointers = before.pointers.filter((p) => p.table !== "item");
        }
        for (const entityId of entityIds) {
          const ref = {
            projectId,
            model: "Entity" as const,
            targetId: entityId,
          };
          await lockRecord(tx, ref);
          if (!before) continue;
          const entity = await captureRecord(tx, ref, { dependents: true });
          if (entity) absorbCascade(before, entity);
        }
        await tx.entity.deleteMany({ where: { id: { in: entityIds } } });
      }

      await tx.itemType.delete({ where: { id: itemType.id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "ItemType",
        targetId: itemType.id,
        before,
      });
    });
  }

  private async generateUniqueSlug(
    db: Tx,
    projectId: string,
    name: string,
    excludeId?: string,
  ): Promise<string> {
    const base = slugify(name);
    let slug = base;
    let counter = 0;

    while (true) {
      const existing = await db.itemType.findUnique({
        where: { projectId_slug: { projectId, slug } },
        select: { id: true },
      });

      if (!existing || existing.id === excludeId) return slug;
      counter++;
      slug = `${base}-${counter}`;
    }
  }
}

/** A type's item count, of the items the reader may see. */
function itemCount(reader: Visibility) {
  return {
    _count: { select: { items: { where: { entity: reader.where.entity() } } } },
  } as const;
}
