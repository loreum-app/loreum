import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { FormerSlug } from "@loreum/types";
import { EntityType, Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { Tx } from "../audit/record-snapshot";
import {
  DescribedField,
  describeFields,
  FieldDefinition,
  mergeCustomFields,
  readFieldSchema,
  referencedEntityIds,
} from "../entity-field-schemas/field-schema";
import { CreateEntityDto } from "./dto/create-entity.dto";
import { UpdateEntityDto } from "./dto/update-entity.dto";
import { generateUniqueSlug } from "../common/utils/slug";
import {
  EntityImageUrls,
  effectiveImageCrop,
  effectiveImageUrl,
} from "../images/entity-image-urls";
import {
  galleryImageView,
  galleryInclude,
  GalleryRow,
} from "../images/gallery-view";
import {
  assertEntitiesInProject,
  assertItemTypeInProject,
  assertMapInProject,
  assertOrganizationInProject,
} from "../common/utils/project-refs";
import {
  assertMainNameNotAnOtherName,
  entityNamesInclude,
  prepareNames,
  withNameViews,
  writeNames,
} from "./entity-names";
import {
  entityStatusesInclude,
  loadStatusCalendar,
  prepareStatuses,
  StatusCalendar,
  withStatusViews,
  writeStatuses,
} from "./entity-statuses";
import {
  ownerFormerSlugs,
  recordFormerSlug,
  resolveEntitySlug,
} from "./entity-slugs";

const listInclude = {
  character: true,
  location: true,
  organization: true,
  item: { include: { itemType: true } },
  entityTags: { include: { tag: true } },
  names: entityNamesInclude,
  statuses: entityStatusesInclude,
} as const;

const hubInclude = {
  character: true,
  location: true,
  organization: {
    include: {
      parentOrg: {
        include: { entity: { select: { name: true, slug: true } } },
      },
      members: {
        include: {
          character: {
            include: {
              entity: { select: { id: true, name: true, slug: true } },
            },
          },
        },
      },
    },
  },
  item: { include: { itemType: true } },
  sourceRelationships: {
    include: {
      targetEntity: {
        select: { id: true, name: true, slug: true, type: true },
      },
    },
  },
  targetRelationships: {
    include: {
      sourceEntity: {
        select: { id: true, name: true, slug: true, type: true },
      },
    },
  },
  timelineEventEntities: {
    include: {
      timelineEvent: {
        select: { id: true, name: true, date: true, significance: true },
      },
    },
  },
  loreArticleEntities: {
    include: {
      loreArticle: {
        select: {
          id: true,
          title: true,
          slug: true,
          category: { select: { name: true } },
        },
      },
    },
  },
  entityTags: {
    include: {
      tag: { select: { id: true, name: true, color: true } },
    },
  },
  gallery: galleryInclude,
  names: entityNamesInclude,
  statuses: entityStatusesInclude,
} as const;

type HubRow = Prisma.EntityGetPayload<{ include: typeof hubInclude }>;

/**
 * An entity as the record page reads it, for the world's owner. Lore links
 * carry the category name, as they did before categories were records.
 * `formerSlugs` lists the former slugs that still lead to the entity (see
 * ownerFormerSlugs).
 */
function toHub(
  entity: HubRow,
  calendar: StatusCalendar,
  formerSlugs: FormerSlug[],
) {
  return {
    ...withStatusViews(withNameViews(entity, calendar), calendar),
    formerSlugs,
    loreArticleEntities: entity.loreArticleEntities.map((link) => ({
      ...link,
      loreArticle: {
        ...link.loreArticle,
        category: link.loreArticle.category?.name ?? null,
      },
    })),
  };
}

type ExtensionKey = "character" | "location" | "organization";

const EXTENSION_TYPE: Record<ExtensionKey, EntityType> = {
  character: "CHARACTER",
  location: "LOCATION",
  organization: "ORGANIZATION",
};

@Injectable()
export class EntitiesService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private imageUrls: EntityImageUrls,
  ) {}

  /**
   * An entity with its gallery in the API's gallery shape, and imageUrl and
   * imageCrop set to the image it shows (see effectiveImageUrl).
   */
  private withGalleryView<
    T extends { imageUrl: string | null; gallery: GalleryRow[] },
  >(entity: T) {
    const urlFor = (id: string) => this.imageUrls.urlFor(id);
    const profile = entity.gallery.find((row) => row.isProfile);
    return {
      ...entity,
      imageUrl: effectiveImageUrl(entity.imageUrl, profile?.imageId, urlFor),
      imageCrop: effectiveImageCrop(profile),
      gallery: entity.gallery.map((row) => galleryImageView(row, urlFor)),
    };
  }

  /** The record page's view of an entity (see toHub), read through `db`. */
  private async hubView(db: Tx, entity: HubRow) {
    return this.withGalleryView(
      toHub(
        entity,
        await loadStatusCalendar(db, entity.projectId),
        await ownerFormerSlugs(db, entity),
      ),
    );
  }

  private async assertReferences(
    db: Tx,
    projectId: string,
    dto: CreateEntityDto | UpdateEntityDto,
  ) {
    await assertItemTypeInProject(db, projectId, dto.item?.itemTypeId);
    await assertMapInProject(db, projectId, dto.location?.mapId);
    await assertOrganizationInProject(
      db,
      projectId,
      dto.organization?.parentOrgId,
    );
  }

  /**
   * Names must be unique within a type, so a list of one type never shows two
   * entries a person cannot tell apart. Scope is the built-in type, and for
   * items the custom type as well: a "Guard" character and a "Guard" location
   * are fine, as are an "Excalibur" in Weapons and one in Relics. Items with no
   * custom type form their own group.
   */
  private async assertNameAvailable(
    db: Tx,
    projectId: string,
    type: EntityType,
    name: string,
    itemTypeId: string | null,
    excludeEntityId?: string,
  ) {
    const clash = await db.entity.findFirst({
      where: {
        projectId,
        type,
        name: { equals: name.trim(), mode: "insensitive" },
        ...(excludeEntityId && { id: { not: excludeEntityId } }),
        ...(type === "ITEM" && { item: { is: { itemTypeId } } }),
      },
      select: { id: true },
    });

    if (clash) {
      throw new ConflictException(
        `Another entity of this type is already called "${name.trim()}". Give this one a different name.`,
      );
    }
  }

  /**
   * Extension fields for a create or update, with custom field values checked
   * against the project's schema and merged over the current values by key.
   */
  private async extensionData(
    db: Tx,
    projectId: string,
    key: ExtensionKey,
    fields: { customFields?: Record<string, unknown> },
    currentCustomFields: unknown,
  ): Promise<Record<string, unknown>> {
    const { customFields, ...rest } = fields;
    if (customFields === undefined) return rest;

    const schemaRow = await db.entityFieldSchema.findUnique({
      where: {
        projectId_entityType: { projectId, entityType: EXTENSION_TYPE[key] },
      },
    });
    const schema = readFieldSchema(schemaRow?.fieldSchema);
    const merged = await this.mergeFieldValues(
      db,
      projectId,
      schema,
      currentCustomFields,
      customFields,
    );
    return { ...rest, customFields: merged };
  }

  /**
   * Item field values for a create or update, checked against the schema of
   * the item's custom type and merged over the current values by key, with
   * the same rules as custom fields on built-in types. An untyped item has no
   * schema, so it accepts only nulls that clear stored values.
   */
  private async itemFieldData(
    db: Tx,
    projectId: string,
    itemTypeId: string | null | undefined,
    changes: Record<string, unknown>,
    currentFields: unknown,
  ): Promise<Prisma.InputJsonValue> {
    const itemType = itemTypeId
      ? await db.itemType.findUnique({
          where: { id: itemTypeId },
          select: { fieldSchema: true },
        })
      : null;
    const schema = readFieldSchema(itemType?.fieldSchema);
    return this.mergeFieldValues(db, projectId, schema, currentFields, changes);
  }

  private async mergeFieldValues(
    db: Tx,
    projectId: string,
    schema: FieldDefinition[],
    current: unknown,
    changes: Record<string, unknown>,
  ): Promise<Prisma.InputJsonValue> {
    const merged = mergeCustomFields(
      schema,
      (current as Record<string, unknown> | null) ?? {},
      changes,
    );
    await assertEntitiesInProject(
      db,
      projectId,
      referencedEntityIds(schema, changes),
    );
    return merged as Prisma.InputJsonValue;
  }

  async create(projectId: string, dto: CreateEntityDto, audit?: AuditContext) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await this.assertReferences(tx, projectId, dto);
      await this.assertNameAvailable(
        tx,
        projectId,
        dto.type,
        dto.name,
        dto.item?.itemTypeId ?? null,
      );
      const names = dto.names
        ? await prepareNames(tx, projectId, dto.name, dto.names)
        : [];
      const statuses = dto.statuses
        ? await prepareStatuses(tx, projectId, null, dto.statuses)
        : [];
      const slug = await generateUniqueSlug(tx, "entity", dto.name, projectId);

      const entity = await tx.entity.create({
        data: {
          projectId,
          type: dto.type,
          name: dto.name,
          slug,
          summary: dto.summary,
          description: dto.description,
          backstory: dto.backstory,
          secrets: dto.secrets,
          notes: dto.notes,
          imageUrl: dto.imageUrl,
        },
      });

      switch (dto.type) {
        case "CHARACTER":
          await tx.character.create({
            data: {
              entityId: entity.id,
              ...(await this.extensionData(
                tx,
                projectId,
                "character",
                dto.character ?? {},
                {},
              )),
            },
          });
          break;
        case "LOCATION":
          await tx.location.create({
            data: {
              entityId: entity.id,
              ...(await this.extensionData(
                tx,
                projectId,
                "location",
                dto.location ?? {},
                {},
              )),
            },
          });
          break;
        case "ORGANIZATION":
          await tx.organization.create({
            data: {
              entityId: entity.id,
              ...(await this.extensionData(
                tx,
                projectId,
                "organization",
                dto.organization ?? {},
                {},
              )),
            },
          });
          break;
        case "ITEM":
          await tx.item.create({
            data: {
              entityId: entity.id,
              itemTypeId: dto.item?.itemTypeId,
              fields: await this.itemFieldData(
                tx,
                projectId,
                dto.item?.itemTypeId,
                dto.item?.fields ?? {},
                {},
              ),
            },
          });
          break;
      }

      const tagIds = await this.resolveTagNames(tx, projectId, dto.tags);
      if (tagIds.length) {
        await tx.entityTag.createMany({
          data: tagIds.map((tagId) => ({ entityId: entity.id, tagId })),
          skipDuplicates: true,
        });
      }
      await writeNames(tx, entity.id, names);
      await writeStatuses(tx, entity.id, statuses);

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Entity",
        targetId: entity.id,
      });

      const calendar = await loadStatusCalendar(tx, projectId);
      return this.imageUrls.resolve(
        withStatusViews(
          withNameViews(
            await tx.entity.findUniqueOrThrow({
              where: { id: entity.id },
              include: listInclude,
            }),
            calendar,
          ),
          calendar,
        ),
        tx,
      );
    });
  }

  /** Resolve tag names to ids, creating tags that do not exist yet. */
  private async resolveTagNames(
    db: Tx,
    projectId: string,
    names?: string[],
  ): Promise<string[]> {
    const wanted = [
      ...new Set((names ?? []).map((n) => n.trim()).filter(Boolean)),
    ];
    if (!wanted.length) return [];
    const existing = await db.tag.findMany({
      where: { projectId, name: { in: wanted } },
      select: { id: true, name: true },
    });
    const known = new Set(existing.map((t) => t.name));
    const missing = wanted.filter((n) => !known.has(n));
    if (missing.length) {
      await db.tag.createMany({
        data: missing.map((name) => ({ projectId, name })),
        skipDuplicates: true,
      });
    }
    const all = await db.tag.findMany({
      where: { projectId, name: { in: wanted } },
      select: { id: true },
    });
    return all.map((t) => t.id);
  }

  async findAllByProject(
    projectId: string,
    filters?: { type?: string; q?: string; itemType?: string },
  ) {
    const where: Record<string, unknown> = { projectId };

    if (filters?.type) {
      where.type = filters.type;
    }

    // "none" lists items that belong to no custom type; without it they would
    // appear on no type's page at all.
    if (filters?.itemType === "none") {
      where.item = { is: { itemTypeId: null } };
    } else if (filters?.itemType) {
      where.item = { is: { itemType: { is: { slug: filters.itemType } } } };
    }

    // Any of the entity's names matches, secret ones included: this list is
    // for the world's owner and their AI.
    if (filters?.q) {
      const contains = { contains: filters.q, mode: "insensitive" as const };
      where.OR = [{ name: contains }, { names: { some: { name: contains } } }];
    }

    const [rows, calendar] = await Promise.all([
      this.prisma.entity.findMany({
        where,
        orderBy: { name: "asc" },
        include: listInclude,
      }),
      loadStatusCalendar(this.prisma, projectId),
    ]);
    return this.imageUrls.resolve(
      rows.map((row) =>
        withStatusViews(withNameViews(row, calendar), calendar),
      ),
    );
  }

  /**
   * The entity that has this slug now. Writes address an entity by its
   * current slug only, so a change never lands on an entity the caller did
   * not mean; when the slug is another address of an entity (see
   * resolveEntitySlug), the error names the current slug to use.
   */
  async findBySlug(projectId: string, slug: string, db: Tx = this.prisma) {
    const entity = await db.entity.findUnique({
      where: { projectId_slug: { projectId, slug } },
      include: listInclude,
    });

    if (!entity) {
      const otherId = await resolveEntitySlug(db, projectId, slug, {
        includeSecretNames: true,
      });
      const other =
        otherId &&
        (await db.entity.findUnique({
          where: { id: otherId },
          select: { slug: true },
        }));
      throw new NotFoundException(
        other
          ? `No entity has the slug "${slug}" now; it leads to "${other.slug}". Use that slug to change it.`
          : "Entity not found",
      );
    }

    return entity;
  }

  /**
   * An entity with everything connected to it. Besides the current slug, a
   * former slug or the slug form of an other name finds it (see
   * resolveEntitySlug); the result carries the current slug, so callers can
   * tell when they asked by another address.
   */
  async findBySlugWithHub(projectId: string, slug: string) {
    const id = await resolveEntitySlug(this.prisma, projectId, slug, {
      includeSecretNames: true,
    });
    const entity =
      id &&
      (await this.prisma.entity.findUnique({
        where: { id },
        include: hubInclude,
      }));

    if (!entity) {
      throw new NotFoundException("Entity not found");
    }

    return this.hubView(this.prisma, entity);
  }

  /**
   * An entity's custom field values (built-in types) or type field values
   * (items) in display order, with units, sections, and entity_ref values
   * resolved to the entities they name. Retired values come last.
   */
  async describeFieldValues(
    projectId: string,
    entity: {
      type: EntityType;
      character: { customFields: unknown } | null;
      location: { customFields: unknown } | null;
      organization: { customFields: unknown } | null;
      item: {
        fields: unknown;
        itemType: { fieldSchema: unknown } | null;
      } | null;
    },
  ): Promise<DescribedField[]> {
    let schema: FieldDefinition[];
    let values: unknown;
    if (entity.type === "ITEM") {
      schema = readFieldSchema(entity.item?.itemType?.fieldSchema);
      values = entity.item?.fields;
    } else {
      const row = await this.prisma.entityFieldSchema.findUnique({
        where: {
          projectId_entityType: { projectId, entityType: entity.type },
        },
        select: { fieldSchema: true },
      });
      schema = readFieldSchema(row?.fieldSchema);
      values = (entity.character ?? entity.location ?? entity.organization)
        ?.customFields;
    }
    const record =
      values && typeof values === "object" && !Array.isArray(values)
        ? (values as Record<string, unknown>)
        : {};
    const refIds = referencedEntityIds(schema, record);
    const refs = refIds.length
      ? await this.prisma.entity.findMany({
          where: { projectId, id: { in: refIds } },
          select: { id: true, name: true, slug: true, type: true },
        })
      : [];
    return describeFields(schema, record, new Map(refs.map((r) => [r.id, r])));
  }

  async update(
    projectId: string,
    slug: string,
    dto: UpdateEntityDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const { id } = await this.findBySlug(projectId, slug, tx);
      const before = await ledger.capture(projectId, "Entity", id, "update", {
        newName: dto.name,
      });
      // Read again under the lock: custom field merging and the name check
      // must see the latest committed state, not one an undo just replaced.
      const entity = await tx.entity.findUniqueOrThrow({
        where: { id },
        include: listInclude,
      });
      await this.assertReferences(tx, projectId, dto);

      const data: Record<string, unknown> = {};
      if (dto.summary !== undefined) data.summary = dto.summary;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.backstory !== undefined) data.backstory = dto.backstory;
      if (dto.secrets !== undefined) data.secrets = dto.secrets;
      if (dto.notes !== undefined) data.notes = dto.notes;
      if (dto.imageUrl !== undefined) {
        // Clients may send back the imageUrl they read, which is the profile
        // image's URL when there is one; that is not a change.
        const profile = await tx.entityImage.findFirst({
          where: { entityId: entity.id, isProfile: true },
          select: { imageId: true },
        });
        const shown = effectiveImageUrl(
          entity.imageUrl,
          profile?.imageId,
          (id) => this.imageUrls.urlFor(id),
        );
        if (dto.imageUrl !== shown) {
          // A directly set external URL replaces the profile image as what
          // the entity shows; the gallery keeps its images.
          data.imageUrl = dto.imageUrl;
          await tx.entityImage.updateMany({
            where: { entityId: entity.id, isProfile: true },
            data: { isProfile: false },
          });
        }
      }

      // Moving an item to another type can collide there just as a rename
      // can, so the check runs whenever either side of (name, type) changes.
      const nextItemTypeId =
        dto.item?.itemTypeId !== undefined
          ? dto.item.itemTypeId
          : (entity.item?.itemTypeId ?? null);
      const typeChanged =
        entity.type === "ITEM" &&
        nextItemTypeId !== (entity.item?.itemTypeId ?? null);

      if (dto.name !== undefined || typeChanged) {
        await this.assertNameAvailable(
          tx,
          projectId,
          entity.type,
          dto.name ?? entity.name,
          nextItemTypeId,
          entity.id,
        );
      }

      const mainName = dto.name ?? entity.name;
      const names =
        dto.names !== undefined
          ? await prepareNames(tx, projectId, mainName, dto.names)
          : undefined;
      if (dto.name !== undefined && names === undefined) {
        assertMainNameNotAnOtherName(dto.name, entity.names);
      }
      const statuses =
        dto.statuses !== undefined
          ? await prepareStatuses(tx, projectId, entity.id, dto.statuses)
          : undefined;

      if (dto.name !== undefined) {
        data.name = dto.name;
        data.slug = await generateUniqueSlug(
          tx,
          "entity",
          dto.name,
          projectId,
          entity.id,
        );
      }

      await tx.entity.update({ where: { id: entity.id }, data });
      if (typeof data.slug === "string") {
        await recordFormerSlug(tx, {
          projectId,
          entityId: entity.id,
          from: entity.slug,
          to: data.slug,
          name: entity.name,
        });
      }
      if (names !== undefined) await writeNames(tx, entity.id, names);
      if (statuses !== undefined) {
        await writeStatuses(tx, entity.id, statuses);
      }

      if (dto.tags !== undefined) {
        const tagIds = await this.resolveTagNames(tx, projectId, dto.tags);
        await tx.entityTag.deleteMany({ where: { entityId: entity.id } });
        if (tagIds.length) {
          await tx.entityTag.createMany({
            data: tagIds.map((tagId) => ({ entityId: entity.id, tagId })),
            skipDuplicates: true,
          });
        }
      }

      if (dto.character) {
        const charData = await this.extensionData(
          tx,
          projectId,
          "character",
          dto.character,
          entity.character?.customFields,
        );
        await tx.character.upsert({
          where: { entityId: entity.id },
          create: { entityId: entity.id, ...charData },
          update: charData,
        });
      }
      if (dto.location) {
        const locData = await this.extensionData(
          tx,
          projectId,
          "location",
          dto.location,
          entity.location?.customFields,
        );
        await tx.location.upsert({
          where: { entityId: entity.id },
          create: { entityId: entity.id, ...locData },
          update: locData,
        });
      }
      if (dto.organization) {
        const orgData = await this.extensionData(
          tx,
          projectId,
          "organization",
          dto.organization,
          entity.organization?.customFields,
        );
        await tx.organization.upsert({
          where: { entityId: entity.id },
          create: { entityId: entity.id, ...orgData },
          update: orgData,
        });
      }
      if (dto.item) {
        // Values are checked against the type the item has after this update,
        // so a move and new values for the new type's fields can be one call.
        const fields =
          dto.item.fields !== undefined
            ? await this.itemFieldData(
                tx,
                projectId,
                nextItemTypeId,
                dto.item.fields ?? {},
                entity.item?.fields,
              )
            : undefined;
        await tx.item.upsert({
          where: { entityId: entity.id },
          create: {
            entityId: entity.id,
            itemTypeId: dto.item.itemTypeId,
            fields: fields ?? {},
          },
          update: {
            itemTypeId: dto.item.itemTypeId,
            ...(fields !== undefined && { fields }),
          },
        });
      }

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Entity",
        targetId: entity.id,
        before,
      });

      return this.hubView(
        tx,
        await tx.entity.findUniqueOrThrow({
          where: { id: entity.id },
          include: hubInclude,
        }),
      );
    });
  }

  async delete(projectId: string, slug: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const entity = await this.findBySlug(projectId, slug, tx);
      const before = await ledger.capture(
        projectId,
        "Entity",
        entity.id,
        "delete",
      );

      await tx.entity.delete({ where: { id: entity.id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Entity",
        targetId: entity.id,
        before,
      });
    });
  }

  private async findMembership(
    db: Tx,
    projectId: string,
    orgSlug: string,
    characterSlug: string,
  ) {
    const org = await this.findBySlug(projectId, orgSlug, db);
    if (org.type !== "ORGANIZATION") {
      throw new NotFoundException("Entity is not an organization");
    }

    const character = await this.findBySlug(projectId, characterSlug, db);
    if (character.type !== "CHARACTER") {
      throw new NotFoundException("Entity is not a character");
    }

    const member = await db.orgMember.findUnique({
      where: {
        characterId_organizationId: {
          characterId: character.id,
          organizationId: org.id,
        },
      },
    });
    return { org, character, member };
  }

  /** Membership is part of the organization's state, recorded as its UPDATE. */
  async addOrgMember(
    projectId: string,
    orgSlug: string,
    characterSlug: string,
    role?: string,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const { org } = await this.findMembership(
        tx,
        projectId,
        orgSlug,
        characterSlug,
      );
      const before = await ledger.capture(
        projectId,
        "Entity",
        org.id,
        "update",
      );
      const { character, member } = await this.findMembership(
        tx,
        projectId,
        orgSlug,
        characterSlug,
      );
      if (member) {
        throw new ConflictException("Character is already a member");
      }

      await tx.orgMember.create({
        data: {
          characterId: character.id,
          organizationId: org.id,
          role: role || null,
        },
      });

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Entity",
        targetId: org.id,
        before,
      });

      return this.hubView(
        tx,
        await tx.entity.findUniqueOrThrow({
          where: { id: org.id },
          include: hubInclude,
        }),
      );
    });
  }

  async removeOrgMember(
    projectId: string,
    orgSlug: string,
    characterSlug: string,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const { org } = await this.findMembership(
        tx,
        projectId,
        orgSlug,
        characterSlug,
      );
      const before = await ledger.capture(
        projectId,
        "Entity",
        org.id,
        "update",
      );
      const { character, member } = await this.findMembership(
        tx,
        projectId,
        orgSlug,
        characterSlug,
      );
      if (!member) {
        throw new NotFoundException("Character is not a member");
      }

      await tx.orgMember.delete({
        where: {
          characterId_organizationId: {
            characterId: character.id,
            organizationId: org.id,
          },
        },
      });

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Entity",
        targetId: org.id,
        before,
      });

      return this.hubView(
        tx,
        await tx.entity.findUniqueOrThrow({
          where: { id: org.id },
          include: hubInclude,
        }),
      );
    });
  }
}
