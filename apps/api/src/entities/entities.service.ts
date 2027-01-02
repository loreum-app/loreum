import { omit } from "../common/utils/omit";
import { inShownNameOrder } from "../projects/story-cutoff";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { promoteAfterDelete } from "../storyboard/scene-lists";
import {
  QUEST_REF_TARGET,
  SPECIES_FIELD_KEY,
  type FormerSlug,
  type RelabelInput,
} from "@loreum/types";
import { EntityType, Prisma } from "../../generated/prisma/client";
import { Visibility } from "../world-access/visibility";
import { requirementOf } from "../relationships/tree-requirements";
import { FIELD_VALUES_MAX } from "../common/text-limits";
import { PrismaService } from "../prisma/prisma.service";
import {
  assertTextsAsShown,
  namesTheCharacter,
  noteHiddenEndsLost,
} from "../world-access/player-edits";
import { secretFlag } from "../world-access/record-secrets";
import {
  writeKnowledge,
  writeListKnowledge,
} from "../knowledge/knowledge-writes";
import { AppConfig } from "../config/app.config";
import {
  AuditLedgerService,
  type LedgerWriter,
} from "../audit/audit-ledger.service";
import { actorUserId, AuditContext } from "../audit/audit.types";
import { assertAsExpected } from "../audit/expected-values";
import { Tx } from "../audit/record-snapshot";
import { resolveTagNames } from "../tags/tag-names";
import {
  DescribedField,
  describeFields,
  FieldDefinition,
  linkedIds,
  mapLinkValues,
  mergeCustomFields,
  readFieldSchema,
  typedLinkCells,
} from "../entity-field-schemas/field-schema";
import { assertLinkCellTypes } from "../entity-field-schemas/link-cell-types";
import { loadLinkedRecords } from "../entity-field-schemas/linked-records";
import {
  type EntityFieldsSource,
  entitySheetSeenBy,
  type SheetSeen,
} from "../entity-field-schemas/wiki-sheet";
import { CreateEntityDto } from "./dto/create-entity.dto";
import { UpdateEntityDto } from "./dto/update-entity.dto";
import {
  calculatedValues,
  genderColumn,
  relabelCandidates,
  relabelFor,
} from "@loreum/references";
import { relabelSide } from "../relationships/relationship-writes";
import {
  relationshipCore,
  relationshipCoreSelect,
  relationshipEntityIds,
  type RelationshipCoreRow,
} from "../relationships/relationship-view";
import { loadEntityLives, type DatedLife } from "./entity-life";
import { createSections, saveSections } from "../sections/section-writes";
import {
  withAuthorSections,
  withSectionsFor,
  type AuthorSection,
} from "../sections/section-reads";
import { assertPronounsAllowed, visiblePronouns } from "./pronouns";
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
  assertQuestsInProject,
  resolveEntityRefs,
  resolveItemTypeRef,
  resolveQuestRefs,
} from "../common/utils/project-refs";
import {
  assertMainNameNotAnOtherName,
  entityNamesInclude,
  prepareNames,
  withNameViews,
  writeNames,
} from "./entity-names";
import { namesFromPatch, statusesFromPatch } from "./entity-patches";
import {
  entityStatusesInclude,
  loadStatusCalendar,
  prepareStatuses,
  withStatusViews,
  writeStatuses,
} from "./entity-statuses";
import { eventReference, type StatusCalendar } from "../timeline/era-calendar";
import {
  characterFields,
  charactersOfSpecies,
  speciesField,
  speciesLinkOf,
  withSpeciesNames,
} from "./species-link";
import {
  ownerFormerSlugs,
  recordFormerSlug,
  resolveEntitySlug,
  uniqueEntitySlug,
} from "./entity-slugs";
import { sameText } from "../common/utils/same-text";

const listInclude = {
  character: true,
  location: true,
  organization: true,
  // A type's description and fields would be repeated for each of its records.
  item: {
    include: {
      itemType: { omit: { description: true, fieldSchema: true } },
    },
  },
  entityTags: { include: { tag: true } },
  names: entityNamesInclude,
  statuses: entityStatusesInclude,
} as const;

/** The texts that a list of entities leaves out; each entity's own page has them. */
const longTexts = {
  description: true,
  backstory: true,
  secrets: true,
  notes: true,
} as const;

const hubEntityRef = { id: true, name: true, slug: true, type: true } as const;
// Hub items kept these record fields before 0.9.0; released clients may
// read them, so the hub still returns them next to the core fields.
const hubRelationshipSelect = {
  ...relationshipCoreSelect,
  projectId: true,
  metadata: true,
  createdAt: true,
} as const;
const hubRelationshipOrder: Prisma.RelationshipOrderByWithRelationInput[] = [
  { createdAt: "asc" },
  { id: "asc" },
];

const hubInclude = {
  character: true,
  location: true,
  organization: {
    include: {
      parentOrg: {
        include: { entity: { select: { name: true, slug: true } } },
      },
    },
  },
  item: { include: { itemType: true } },
  sourceRelationships: {
    orderBy: hubRelationshipOrder,
    select: {
      ...hubRelationshipSelect,
      sourceEntity: { select: { type: true } },
      targetEntity: { select: hubEntityRef },
    },
  },
  targetRelationships: {
    orderBy: hubRelationshipOrder,
    select: {
      ...hubRelationshipSelect,
      sourceEntity: { select: hubEntityRef },
      targetEntity: { select: { type: true } },
    },
  },
  timelineEventEntities: {
    include: {
      timelineEvent: {
        select: {
          id: true,
          name: true,
          date: true,
          dateWritten: true,
          significance: true,
        },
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

/** A hub relationship item: the core fields and the record fields. */
function hubRelationship(
  row: RelationshipCoreRow & {
    projectId: string;
    metadata: Prisma.JsonValue;
    createdAt: Date;
  },
  calendar: StatusCalendar,
  lives: ReadonlyMap<string, DatedLife>,
) {
  return {
    ...relationshipCore(row, calendar, lives),
    projectId: row.projectId,
    sourceEntityId: row.sourceEntityId,
    targetEntityId: row.targetEntityId,
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * An entity as the record page reads it, for the world's owner. Lore links
 * carry the category name, as they did before categories were records.
 * `formerSlugs` lists the former slugs that still lead to the entity (see
 * ownerFormerSlugs).
 */
function toHub(
  entity: HubRow & { sections?: AuthorSection[] },
  calendar: StatusCalendar,
  lives: ReadonlyMap<string, DatedLife>,
  formerSlugs: FormerSlug[],
) {
  return {
    ...withStatusViews(withNameViews(entity, calendar), calendar),
    sourceRelationships: entity.sourceRelationships.map((row) => ({
      ...hubRelationship(row, calendar, lives),
      targetEntity: row.targetEntity,
    })),
    targetRelationships: entity.targetRelationships.map((row) => ({
      ...hubRelationship(row, calendar, lives),
      sourceEntity: row.sourceEntity,
    })),
    formerSlugs,
    timelineEventEntities: entity.timelineEventEntities.map((link) => ({
      ...link,
      timelineEvent: eventReference(link.timelineEvent),
    })),
    loreArticleEntities: entity.loreArticleEntities.map((link) => ({
      ...link,
      loreArticle: {
        ...link.loreArticle,
        category: link.loreArticle.category?.name ?? null,
      },
    })),
  };
}

/**
 * The entity with its character's pronouns hidden unless the world uses them.
 * The stored pronouns are untouched.
 */
function withPronounsView<
  T extends { character?: { pronouns: string | null } | null },
>(entity: T, usePronouns: boolean): T {
  if (usePronouns || !entity.character) return entity;
  return {
    ...entity,
    character: {
      ...entity.character,
      pronouns: visiblePronouns(usePronouns, entity.character.pronouns),
    },
  };
}

/** "A location", "An item": the entity type to start an error message. */
function typePhrase(type: EntityType): string {
  const word = type.toLowerCase();
  return `${/^[aeiou]/.test(word) ? "An" : "A"} ${word}`;
}

/** An update's changes to the entity itself, without relabels. */
type EntityChanges = Omit<UpdateEntityDto, "relabels" | "relabelsFromGender">;

/** The author's list was built from a gender that is no longer stored. */
function genderChangedSinceList(name: string, stored: string | null) {
  return new ConflictException(
    stored === null
      ? `${name}'s gender was cleared after the list was loaded. Reload the list and try again.`
      : `${name}'s gender changed to "${stored}" after the list was loaded. Reload the list and try again.`,
  );
}

function relabelsWithoutGenderChange() {
  return new BadRequestException(
    "Relabels are saved only together with a change of the character's gender.",
  );
}

type ExtensionKey = "character" | "location" | "organization";

/** An entity row as the workspace returns it, with its stored field values. */
interface EntityWithSheet {
  character: { customFields: Prisma.JsonValue } | null;
  location: { customFields: Prisma.JsonValue } | null;
  organization: { customFields: Prisma.JsonValue } | null;
  item: {
    fields: Prisma.JsonValue;
    /** Without its fields in a list. */
    itemType: { id: string; fieldSchema?: Prisma.JsonValue } | null;
  } | null;
}

/** The entries of a stored JSON object whose keys are in `keys`. */
function pickKeys(
  value: Prisma.JsonValue,
  keys: ReadonlySet<string>,
): Prisma.JsonValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => keys.has(key)),
  );
}

/**
 * The entity as a reader who sees only `seen` of its sheet reads it: its
 * stored values limited to the fields shown, and an item's type limited to
 * those fields. Unchanged for a reader who sees the whole sheet.
 */
function withSheetSeen<T extends EntityWithSheet>(
  entity: T,
  seen: SheetSeen,
): T {
  if (seen.whole) return entity;
  const keys = new Set(seen.fields.map((field) => field.key));
  const extension = <E extends { customFields: Prisma.JsonValue } | null>(
    row: E,
  ): E => row && { ...row, customFields: pickKeys(row.customFields, keys) };
  const item = entity.item;
  const fieldSchema = item?.itemType?.fieldSchema;
  return {
    ...entity,
    character: extension(entity.character),
    location: extension(entity.location),
    organization: extension(entity.organization),
    item: item && {
      ...item,
      fields: pickKeys(item.fields, keys),
      itemType: item.itemType && {
        ...item.itemType,
        fieldSchema: Array.isArray(fieldSchema)
          ? fieldSchema.filter(
              (field) =>
                !!field &&
                typeof field === "object" &&
                !Array.isArray(field) &&
                typeof field.key === "string" &&
                keys.has(field.key),
            )
          : fieldSchema,
      },
    },
  };
}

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
    private config: AppConfig,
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

  /**
   * The record page's view of an entity (see toHub), read through `db`.
   * Relationship ages count only the status changes the reader may see.
   */
  private async hubView(db: Tx, entity: HubRow, visibility: Visibility) {
    const calendar = await loadStatusCalendar(db, entity.projectId);
    const lives = await loadEntityLives(
      db,
      entity.projectId,
      relationshipEntityIds([
        ...entity.sourceRelationships,
        ...entity.targetRelationships,
      ]),
      {
        includeSecret: visibility.shownSecrets,
        hiddenStatuses: visibility.hidden?.statuses,
        calendar,
      },
    );
    const sheet = await this.sheetSeenBy(
      db,
      entity.projectId,
      entity,
      visibility,
    );
    // Calculated values read linked records through the reader's
    // visibility, and the former addresses are the owner's to manage.
    const { links } = await loadLinkedRecords(
      db,
      entity.projectId,
      sheet.fields,
      linkedIds(sheet.fields, sheet.values),
      visibility,
    );
    const formerSlugs = visibility.restricted
      ? []
      : await ownerFormerSlugs(db, entity);
    const [withSections] = await withSectionsFor(visibility, db, "Entity", [
      entity,
    ]);
    const [shown] = await withSpeciesNames(
      db,
      entity.projectId,
      [withSheetSeen(withSections!, sheet)],
      visibility,
    );
    const speciesCharacters = await this.imageUrls.resolve(
      await charactersOfSpecies(db, entity.projectId, entity.id, visibility),
      db,
    );
    return this.withGalleryView(
      withPronounsView(
        {
          ...toHub(shown!, calendar, lives, formerSlugs),
          speciesCharacters,
          requirement: await requirementOf(db, entity, (id) =>
            visibility.hides(id),
          ),
          calculated: sheet.whole
            ? calculatedValues(sheet.fields, sheet.values, { links })
            : {},
        },
        await this.usesPronouns(entity.projectId, db),
      ),
    );
  }

  /** Whether the world shows pronouns (its "Use pronouns" setting). */
  async usesPronouns(projectId: string, db: Tx | PrismaService = this.prisma) {
    const { usePronouns } = await db.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { usePronouns: true },
    });
    return usePronouns;
  }

  /**
   * The relabels to offer when a character's gender moves to another column,
   * for MCP callers (see relabelCandidates). Nothing is relabeled here.
   */
  async relabelSuggestions(
    projectId: string,
    entityId: string,
    oldGender: string | null,
    newGender: string | null,
  ) {
    const relationships = await this.prisma.relationship.findMany({
      where: {
        projectId,
        OR: [{ sourceEntityId: entityId }, { targetEntityId: entityId }],
      },
      select: {
        id: true,
        sourceEntityId: true,
        targetEntityId: true,
        label: true,
        targetLabel: true,
        sourceEntity: { select: { name: true, slug: true } },
        targetEntity: { select: { name: true, slug: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    const others = new Map(
      relationships.map((r) => [
        r.sourceEntityId === entityId ? r.targetEntityId : r.sourceEntityId,
        r.sourceEntityId === entityId ? r.targetEntity : r.sourceEntity,
      ]),
    );
    return relabelCandidates(entityId, oldGender, newGender, relationships).map(
      ({ otherEntityId, ...candidate }) => ({
        ...candidate,
        other: others.get(otherEntityId)!,
      }),
    );
  }

  /**
   * The changes with item.itemTypeId given as a custom type's id or current
   * slug replaced by the type's id, which is what is stored. The caller's
   * object is left as it was. A value that names no type in the project is
   * kept, so assertReferences refuses it.
   */
  private async withItemTypeId<
    D extends { item?: { itemTypeId?: string | null } },
  >(db: Tx, projectId: string, dto: D): Promise<D> {
    const ref = dto.item?.itemTypeId;
    if (!ref) return dto;
    const itemTypeId = await resolveItemTypeRef(db, projectId, ref);
    return itemTypeId === ref
      ? dto
      : { ...dto, item: { ...dto.item, itemTypeId } };
  }

  private async assertReferences(
    db: Tx,
    projectId: string,
    dto: CreateEntityDto | UpdateEntityDto,
  ) {
    await assertItemTypeInProject(db, projectId, dto.item?.itemTypeId);
    await assertMapInProject(db, projectId, dto.location?.mapId);
  }

  /** Refuses type-specific fields that belong to another entity type. */
  private assertFieldsMatchType(
    type: EntityType,
    dto: CreateEntityDto | UpdateEntityDto,
  ) {
    const keys: [
      "character" | "location" | "organization" | "item",
      EntityType,
    ][] = [
      ["character", "CHARACTER"],
      ["location", "LOCATION"],
      ["organization", "ORGANIZATION"],
      ["item", "ITEM"],
    ];
    for (const [key, owner] of keys) {
      if (dto[key] !== undefined && owner !== type) {
        throw new BadRequestException(
          `${typePhrase(type)} can't have ${key} fields.`,
        );
      }
    }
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
        name: sameText(name.trim()),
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
   * The kind to store for an entity of `type`: one of the kinds the world
   * defines for the type, or null. Items have custom types instead of kinds.
   */
  private async checkedKind(
    db: Tx,
    projectId: string,
    type: EntityType,
    kind: string | null | undefined,
  ): Promise<string | null> {
    if (kind === undefined || kind === null) return null;
    if (type === "ITEM") {
      throw new BadRequestException(
        "Items have custom types instead of kinds; set item.itemTypeId.",
      );
    }
    const row = await db.entityFieldSchema.findUnique({
      where: { projectId_entityType: { projectId, entityType: type } },
      select: { kinds: true },
    });
    const kinds = row?.kinds ?? [];
    const match = kinds.find(
      (k) => k.toLowerCase() === kind.trim().toLowerCase(),
    );
    if (!match) {
      throw new BadRequestException(
        kinds.length
          ? `"${kind}" is not a kind of ${type.toLowerCase()} in this world. Kinds: ${kinds.join(", ")}.`
          : `This world defines no kinds of ${type.toLowerCase()} yet.`,
      );
    }
    return match;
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
    kind: string | null,
    writer: Visibility,
  ): Promise<Record<string, unknown>> {
    const { customFields, ...rest } = fields as {
      customFields?: Record<string, unknown>;
      parentOrgId?: string | null;
    };
    if (key === "organization" && rest.parentOrgId) {
      rest.parentOrgId = await this.parentOrganizationId(
        db,
        projectId,
        rest.parentOrgId,
      );
    }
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
      writer,
      kind,
    );
    return { ...rest, customFields: merged };
  }

  /**
   * Character fields for a create or update: pronouns are refused while the
   * world doesn't use them, and empty gender or pronoun text is stored as null.
   */
  private async characterData(
    db: Tx,
    projectId: string,
    fields: NonNullable<UpdateEntityDto["character"]>,
    currentCustomFields: unknown,
    kind: string | null,
    writer: Visibility,
  ) {
    if (fields.pronouns !== undefined) {
      assertPronounsAllowed(
        await this.usesPronouns(projectId, db),
        fields.pronouns,
      );
    }
    const { gender, pronouns, ...rest } = fields;
    const data: Record<string, unknown> = await this.extensionData(
      db,
      projectId,
      "character",
      rest,
      currentCustomFields,
      kind,
      writer,
    );
    // Emptying the text of a linked species clears the link, unless the same
    // request sets one.
    const clearsSpecies =
      rest.species !== undefined &&
      rest.species.trim() === "" &&
      !speciesLinkOf(fields.customFields);
    if (rest.species || clearsSpecies || data.customFields !== undefined) {
      Object.assign(
        data,
        await this.speciesData(
          db,
          projectId,
          clearsSpecies ? "" : rest.species || undefined,
          data.customFields ?? currentCustomFields,
        ),
      );
    }
    return {
      ...data,
      ...(gender !== undefined && { gender: gender?.trim() || null }),
      ...(pronouns !== undefined && { pronouns: pronouns?.trim() || null }),
    };
  }

  /**
   * What a write stores as a character's species while their species field
   * links to a record: no text (see species-link.ts). Empty text clears the
   * link. Other words than the record's name are refused. A link to a deleted
   * record is dropped for them.
   */
  private async speciesData(
    db: Tx,
    projectId: string,
    text: string | undefined,
    customFields: unknown,
  ): Promise<{ species?: null; customFields?: Prisma.InputJsonValue }> {
    const link = speciesLinkOf(customFields);
    if (!link || !speciesField(await characterFields(db, projectId))) return {};
    if (text === undefined) return { species: null };
    const kept = omit(customFields as Prisma.JsonObject, SPECIES_FIELD_KEY);
    const unlinked = { customFields: kept as Prisma.InputJsonObject };
    if (text === "") return { species: null, ...unlinked };
    const linked = await db.entity.findFirst({
      where: { projectId, id: link },
      select: { name: true },
    });
    if (!linked) return unlinked;
    if (text.trim().toLowerCase() !== linked.name.trim().toLowerCase()) {
      throw new BadRequestException(
        `This character's species links to "${linked.name}". Change the link in customFields.${SPECIES_FIELD_KEY}, or clear it before writing other words.`,
      );
    }
    return { species: null };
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
    // Only authors write items.
    return this.mergeFieldValues(
      db,
      projectId,
      schema,
      currentFields,
      changes,
      Visibility.all(),
    );
  }

  /** A parent organization given by id or current slug, as its id. */
  private async parentOrganizationId(
    db: Tx,
    projectId: string,
    ref: string,
  ): Promise<string> {
    // Only authors set it.
    const refs = await resolveEntityRefs(
      db,
      projectId,
      [ref],
      Visibility.all(),
    );
    const id = refs.get(ref) ?? ref;
    await assertOrganizationInProject(db, projectId, id);
    return id;
  }

  /**
   * Merges custom field changes over the current values. Link values, of
   * entity_ref fields and table link cells, may name an entity by id or
   * current slug and are stored as ids, which stay valid when the entity is
   * renamed. Every link must name an entity in the world, or a quest for a
   * field or column that refers to quests, and a table link cell must name a
   * record of its column's type while that type exists.
   */
  private async mergeFieldValues(
    db: Tx,
    projectId: string,
    schema: FieldDefinition[],
    current: unknown,
    changes: Record<string, unknown>,
    writer: Visibility,
    kind: string | null = null,
  ): Promise<Prisma.InputJsonValue> {
    const written = linkedIds(schema, changes);
    // A link to a record the writer may not see reads as a link to nothing:
    // it is refused like an unknown slug, with the same message, before any
    // check that could tell the two apart (such as a link cell's type).
    const entities = await resolveEntityRefs(
      db,
      projectId,
      written.entities,
      writer,
    );
    const quests = await resolveQuestRefs(db, projectId, written.quests);
    for (const [ref, id] of quests) if (writer.hides(id)) quests.delete(ref);
    const resolved = mapLinkValues(
      schema,
      changes,
      (ref, target) =>
        (target === QUEST_REF_TARGET ? quests : entities).get(ref) ?? ref,
    );
    const stored = (current as Record<string, unknown> | null) ?? {};
    // A pool maximum can read through a link, so pools written with a
    // calculated maximum are checked against the linked records' values.
    const checksPoolMax = schema.some(
      (f) =>
        f.type === "pool" &&
        f.maxFormula !== undefined &&
        changes[f.key] !== undefined,
    );
    const { links: poolLinks } = checksPoolMax
      ? await loadLinkedRecords(
          db,
          projectId,
          schema,
          linkedIds(schema, stored, resolved),
          writer,
        )
      : { links: undefined };
    const merged = mergeCustomFields(schema, stored, resolved, kind, {
      links: poolLinks,
    });
    const links = linkedIds(schema, resolved);
    const hidden = (id: string) => writer.hides(id);
    await assertEntitiesInProject(db, projectId, links.entities, hidden);
    await assertQuestsInProject(db, projectId, links.quests, hidden);
    await assertLinkCellTypes(db, projectId, typedLinkCells(schema, resolved));
    const size = JSON.stringify(merged).length;
    if (size > FIELD_VALUES_MAX && size > JSON.stringify(stored).length) {
      throw new BadRequestException(
        `The fields of one record can hold at most ${FIELD_VALUES_MAX} characters together.`,
      );
    }
    return merged as Prisma.InputJsonValue;
  }

  async create(
    projectId: string,
    input: CreateEntityDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const { id } = await this.insert(tx, ledger, projectId, input);
      const calendar = await loadStatusCalendar(tx, projectId);
      const [created] = await withSpeciesNames(
        tx,
        projectId,
        await withAuthorSections(tx, "Entity", [
          await tx.entity.findUniqueOrThrow({
            where: { id },
            include: listInclude,
          }),
        ]),
        Visibility.all(),
      );
      return this.imageUrls.resolve(
        withPronounsView(
          withStatusViews(withNameViews(created!, calendar), calendar),
          await this.usesPronouns(projectId, tx),
        ),
        tx,
      );
    });
  }

  /** As create, for callers that make many and don't show them. */
  async createUnseen(
    projectId: string,
    input: CreateEntityDto,
    audit: AuditContext,
  ): Promise<{ id: string; slug: string }> {
    return this.auditLedger.transact(audit, (tx, ledger) =>
      this.insert(tx, ledger, projectId, input),
    );
  }

  private async insert(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    input: CreateEntityDto,
  ): Promise<{ id: string; slug: string }> {
    this.assertFieldsMatchType(input.type, input);
    const dto = await this.withItemTypeId(tx, projectId, input);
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
    const slug = await uniqueEntitySlug(tx, projectId, dto.name);
    const kind = await this.checkedKind(tx, projectId, dto.type, dto.kind);

    const entity = await tx.entity.create({
      data: {
        projectId,
        type: dto.type,
        name: dto.name,
        slug,
        kind,
        summary: dto.summary,
        description: dto.description,
        backstory: dto.backstory,
        secrets: dto.secrets,
        notes: dto.notes,
        imageUrl: dto.imageUrl,
        icon: dto.icon || null,
        secret: secretFlag(this.config, dto.secret),
      },
    });

    switch (dto.type) {
      case "CHARACTER":
        await tx.character.create({
          data: {
            entityId: entity.id,
            ...(await this.characterData(
              tx,
              projectId,
              dto.character ?? {},
              {},
              kind,
              // Only authors create entities.
              Visibility.all(),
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
              kind,
              // Only authors create entities.
              Visibility.all(),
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
              kind,
              // Only authors create entities.
              Visibility.all(),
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

    const tagIds = await resolveTagNames(tx, ledger, projectId, dto.tags);
    if (tagIds.length) {
      await tx.entityTag.createMany({
        data: tagIds.map((tagId) => ({
          projectId,
          entityId: entity.id,
          tagId,
        })),
        skipDuplicates: true,
      });
    }
    await writeNames(tx, entity.id, names);
    await writeStatuses(tx, entity.id, statuses);
    await createSections(
      tx,
      this.config,
      { projectId, model: "Entity", sent: dto, sections: dto.sections },
      entity,
    );
    await writeKnowledge(tx, projectId, "entity", entity.id, dto.knowledge);
    await writeListKnowledge(tx, projectId, "name", entity.id, dto.names ?? []);
    await writeListKnowledge(
      tx,
      projectId,
      "status",
      entity.id,
      dto.statuses ?? [],
    );

    await ledger.record({
      projectId,
      operation: "CREATE",
      model: "Entity",
      targetId: entity.id,
    });
    return { id: entity.id, slug };
  }

  /**
   * The world's entities the reader may see. For a restricted reader the
   * query leaves out hidden entities, and `q` matches only names they may
   * see, so a match never reveals a secret name. The long texts are left out,
   * and authors get `hasDescription` instead.
   */
  async findAllByProject(
    projectId: string,
    filters: { type?: string; q?: string; itemType?: string; kind?: string },
    visibility: Visibility,
  ) {
    const where: Record<string, unknown> = {
      projectId,
      ...visibility.where.entity(),
    };

    if (filters?.type) {
      where.type = filters.type;
    }
    // A kind name, ignoring case; "none" lists entities without a kind.
    if (filters?.kind === "none") {
      where.kind = null;
    } else if (filters?.kind) {
      where.kind = sameText(filters.kind);
    }

    // "none" lists items that belong to no custom type; without it they would
    // appear on no type's page at all.
    if (filters?.itemType === "none") {
      where.item = { is: { itemTypeId: null } };
    } else if (filters?.itemType) {
      where.item = { is: { itemType: { is: { slug: filters.itemType } } } };
    }

    // Any of the entity's names the reader may see matches; authors match
    // secret ones too.
    if (filters?.q) {
      const contains = { contains: filters.q, mode: "insensitive" as const };
      where.OR = visibility.where.entityNameMatches(contains);
    }

    const [
      rows,
      undescribed,
      calendar,
      usePronouns,
      builtInSchemas,
      itemTypes,
    ] = await Promise.all([
      this.prisma.entity.findMany({
        where,
        orderBy: { name: "asc" },
        include: listInclude,
        omit: longTexts,
      }),
      // For a restricted reader it could tell of a text hidden from them.
      visibility.restricted
        ? null
        : this.prisma.entity.findMany({
            where: {
              AND: [
                where,
                { OR: [{ description: null }, { description: "" }] },
              ],
            },
            select: { id: true },
          }),
      loadStatusCalendar(this.prisma, projectId),
      this.usesPronouns(projectId),
      // Authors see every sheet whole, so only restricted readers need them.
      visibility.restricted
        ? this.prisma.entityFieldSchema.findMany({
            where: { projectId },
            select: {
              entityType: true,
              fieldSchema: true,
              showSheetOnWiki: true,
            },
          })
        : [],
      visibility.restricted
        ? this.prisma.itemType.findMany({
            where: { projectId },
            select: { id: true, fieldSchema: true, showSheetOnWiki: true },
          })
        : [],
    ]);
    const builtIn = new Map(builtInSchemas.map((row) => [row.entityType, row]));
    const typeOf = new Map(itemTypes.map((type) => [type.id, type]));
    const sheetOf = (row: (typeof rows)[number]) =>
      entitySheetSeenBy(
        {
          ...row,
          item: row.item && {
            ...row.item,
            itemType: typeOf.get(row.item.itemTypeId ?? "") ?? null,
          },
        },
        builtIn.get(row.type) ?? null,
        visibility,
      );
    const shown = inShownNameOrder(visibility.hidden, rows);
    const withoutText = undescribed && new Set(undescribed.map(({ id }) => id));
    const withSpecies = await withSpeciesNames(
      this.prisma,
      projectId,
      shown.map((row) => ({
        ...(visibility.restricted ? withSheetSeen(row, sheetOf(row)) : row),
        ...(withoutText && { hasDescription: !withoutText.has(row.id) }),
      })),
      visibility,
    );
    return this.imageUrls.resolve(
      withSpecies.map((row) =>
        withPronounsView(
          withStatusViews(withNameViews(row, calendar), calendar),
          usePronouns,
        ),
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
  async findBySlugWithHub(
    projectId: string,
    slug: string,
    visibility: Visibility,
  ) {
    // One rule for every reader's addresses; see resolveEntityAddress.
    const id = await visibility.resolveEntityAddress(
      this.prisma,
      projectId,
      slug,
    );
    if (!id) throw new NotFoundException("Entity not found");
    return this.findByIdWithHub(projectId, id, visibility);
  }

  /** More characters of a species; see charactersOfSpecies. */
  async speciesCharacters(
    projectId: string,
    slug: string,
    visibility: Visibility,
    offset: number,
  ) {
    const id = await visibility.resolveEntityAddress(
      this.prisma,
      projectId,
      slug,
    );
    if (!id) throw new NotFoundException("Entity not found");
    const found = await charactersOfSpecies(
      this.prisma,
      projectId,
      id,
      visibility,
      offset,
    );
    return this.imageUrls.resolve(found ?? { total: 0, characters: [] });
  }

  /** The same entity, by its id. */
  async findByIdWithHub(projectId: string, id: string, visibility: Visibility) {
    const entity = visibility.hides(id)
      ? null
      : await this.prisma.entity.findFirst({
          where: { id, projectId },
          include: hubInclude,
        });
    if (!entity) throw new NotFoundException("Entity not found");
    return this.hubView(this.prisma, entity, visibility);
  }

  /**
   * The part of an entity's sheet `reader` sees (see sheetSeenBy): its
   * type's fields, limited to its kind for built-in types, and their stored
   * values. Values kept from another kind stay stored but aren't returned.
   */
  private async sheetSeenBy(
    db: Tx | PrismaService,
    projectId: string,
    entity: EntityFieldsSource,
    reader: Visibility,
  ): Promise<SheetSeen> {
    const builtIn =
      entity.type === "ITEM"
        ? null
        : await db.entityFieldSchema.findUnique({
            where: {
              projectId_entityType: { projectId, entityType: entity.type },
            },
            select: { fieldSchema: true, showSheetOnWiki: true },
          });
    return entitySheetSeenBy(entity, builtIn, reader);
  }

  /**
   * An entity's custom field values (built-in types) or type field values
   * (items) in display order, with units, sections, link values and table
   * link cells resolved to the entities they name, and calculated values,
   * including those read through links. Retired values come last. Only the
   * part of the sheet the reader sees is described (see sheetSeenBy).
   */
  async describeFieldValues(
    projectId: string,
    entity: EntityFieldsSource,
    reader: Visibility,
  ): Promise<DescribedField[]> {
    const sheets = await this.describeSheets(projectId, [entity], reader);
    return sheets.get(entity.id)!.described;
  }

  /**
   * The sheets of many entities as describeFieldValues gives them, by entity
   * id, each with the fields of its type that the reader sees. The number of
   * queries doesn't grow with the number of entities.
   */
  async describeSheets(
    projectId: string,
    rows: readonly EntityFieldsSource[],
    reader: Visibility,
  ): Promise<
    Map<string, { fields: FieldDefinition[]; described: DescribedField[] }>
  > {
    const builtInTypes = [...new Set(rows.map((row) => row.type))].filter(
      (type) => type !== "ITEM",
    );
    const builtIn = new Map(
      builtInTypes.length
        ? (
            await this.prisma.entityFieldSchema.findMany({
              where: { projectId, entityType: { in: builtInTypes } },
              select: {
                entityType: true,
                fieldSchema: true,
                showSheetOnWiki: true,
              },
            })
          ).map((schema) => [schema.entityType, schema] as const)
        : [],
    );
    const sheets = rows.map((row) => ({
      id: row.id,
      ...entitySheetSeenBy(row, builtIn.get(row.type) ?? null, reader),
    }));
    const linked = sheets.map((sheet) => linkedIds(sheet.fields, sheet.values));
    const { links, entities } = await loadLinkedRecords(
      this.prisma,
      projectId,
      sheets.flatMap((sheet) => sheet.fields),
      {
        entities: [...new Set(linked.flatMap((ids) => ids.entities))],
        quests: [...new Set(linked.flatMap((ids) => ids.quests))],
      },
      reader,
    );
    return new Map(
      sheets.map(({ id, fields, values }) => [
        id,
        {
          fields,
          described: describeFields(fields, values, entities, { links }),
        },
      ]),
    );
  }

  /**
   * Updates an entity. `writer` is what the person writing may see: links
   * to records hidden from them read as links to nothing (see
   * mergeFieldValues).
   */
  async update(
    projectId: string,
    slug: string,
    dto: EntityChanges,
    audit: AuditContext | undefined,
    writer: Visibility,
  ) {
    const { entity } = await this.updateWithEntry(
      projectId,
      slug,
      dto,
      audit,
      writer,
    );
    return entity;
  }

  /** Like `update`, and also names the history entry it recorded, if any. */
  async updateWithEntry(
    projectId: string,
    slug: string,
    dto: EntityChanges,
    audit: AuditContext | undefined,
    writer: Visibility,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const { id } = await this.applyUpdate(
        tx,
        ledger,
        projectId,
        slug,
        dto,
        writer,
        audit,
      );
      const entity = await this.hubView(
        tx,
        await tx.entity.findUniqueOrThrow({
          where: { id },
          include: hubInclude,
        }),
        // As the writer reads the saved rows. Of what a player may change,
        // only the names move what they see: the end of a name, and the
        // name the character goes by.
        namesTheCharacter(dto) ? await writer.refreshed(tx) : writer,
      );
      return {
        entity,
        historyEntryId: ledger.entryIdFor("Entity", id) ?? null,
      };
    });
  }

  /**
   * Saves a change of a character's gender and the relabels the author
   * confirmed for it as one batch: one transaction and one history entry,
   * which one undo reverses whole. The entity is locked first, then each
   * relationship in id order, the order undo locks them in. Nothing is saved
   * when the gender doesn't move to another column (male, female, or
   * neutral), a label isn't the old gender's word, or the gender the list
   * was built from (`relabelsFromGender`, when sent) or a relationship
   * changed after the author's list was loaded (see relabelSide).
   */
  async updateWithRelabels(
    projectId: string,
    slug: string,
    dto: EntityChanges & {
      relabels: RelabelInput[];
      relabelsFromGender?: string | null;
    },
    audit: AuditContext,
  ): ReturnType<EntitiesService["update"]> {
    const { relabels, relabelsFromGender, ...changes } = dto;
    if (relabels.length === 0) {
      return this.update(projectId, slug, changes, audit, Visibility.all());
    }
    const newGender = changes.character?.gender;
    if (newGender === undefined) throw relabelsWithoutGenderChange();
    const sides = new Set(relabels.map((r) => `${r.relationshipId}:${r.side}`));
    if (sides.size !== relabels.length) {
      throw new BadRequestException(
        "A relationship side is listed more than once in the relabels. List each side once.",
      );
    }
    const ordered = [...relabels].sort((a, b) =>
      a.relationshipId < b.relationshipId
        ? -1
        : a.relationshipId > b.relationshipId
          ? 1
          : 0,
    );
    const { result } = await this.auditLedger.batch(
      projectId,
      audit,
      () =>
        this.auditLedger.transact(audit, async (tx, ledger) => {
          // Relabels are an author's change.
          const previous = await this.applyUpdate(
            tx,
            ledger,
            projectId,
            slug,
            changes,
            Visibility.all(),
            audit,
          );
          const oldGender = previous.character?.gender ?? null;
          // Checked first: a list built from another gender would otherwise
          // be refused as a bad request the author can't act on.
          if (
            relabelsFromGender !== undefined &&
            (relabelsFromGender?.trim() || null) !== oldGender
          ) {
            throw genderChangedSinceList(previous.name, oldGender);
          }
          const stored = newGender?.trim() || null;
          // Only a character gets this far: applyUpdate refuses character
          // fields on any other type.
          if (genderColumn(oldGender) === genderColumn(stored)) {
            throw relabelsWithoutGenderChange();
          }
          for (const relabel of ordered) {
            if (relabelFor(relabel.from, oldGender, stored) === null) {
              throw new BadRequestException(
                `The label "${relabel.from}" isn't a word for the character's old gender, so it can't be relabeled.`,
              );
            }
          }
          for (const relabel of ordered) {
            await relabelSide(tx, ledger, projectId, previous.id, relabel);
          }
          return this.hubView(
            tx,
            await tx.entity.findUniqueOrThrow({
              where: { id: previous.id },
              include: hubInclude,
            }),
            Visibility.all(),
          );
        }),
      { lockRenames: changes.name !== undefined },
    );
    return result;
  }

  /**
   * Writes an update and records it. Resolves to the entity as it was
   * before, read under its lock.
   */
  private async applyUpdate(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    slug: string,
    changes: EntityChanges,
    writer: Visibility,
    audit: AuditContext | undefined,
  ) {
    const dto = await this.withItemTypeId(tx, projectId, changes);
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
    await assertAsExpected(dto.expected, async () =>
      writer.redact(
        await this.hubView(
          tx,
          await tx.entity.findUniqueOrThrow({
            where: { id },
            include: hubInclude,
          }),
          writer,
        ),
      ),
    );
    await this.assertReferences(tx, projectId, dto);
    this.assertFieldsMatchType(entity.type, dto);

    const data: Record<string, unknown> = {};
    // Custom field values are checked against the kind after this update.
    const kind =
      dto.kind !== undefined
        ? await this.checkedKind(tx, projectId, entity.type, dto.kind)
        : entity.kind;
    if (dto.kind !== undefined) data.kind = kind;
    if (dto.icon !== undefined) data.icon = dto.icon || null;
    if (dto.summary !== undefined) data.summary = dto.summary;
    if (writer.restricted) await assertTextsAsShown(tx, id, dto, writer);
    const { texts, sectionsChanged } = await saveSections(tx, this.config, {
      projectId,
      model: "Entity",
      recordId: id,
      sent: dto,
      sections: dto.sections,
      writer,
    });
    Object.assign(data, texts);
    if (sectionsChanged) data.updatedAt = new Date();
    if (dto.secrets !== undefined) data.secrets = dto.secrets;
    if (dto.secret !== undefined) {
      data.secret = secretFlag(this.config, dto.secret);
    }
    if (dto.imageUrl !== undefined) {
      // Clients may send back the imageUrl they read, which is the profile
      // image's URL when there is one; that is not a change.
      const profile = await tx.entityImage.findFirst({
        where: { entityId: entity.id, isProfile: true },
        select: { imageId: true },
      });
      const shown = effectiveImageUrl(entity.imageUrl, profile?.imageId, (id) =>
        this.imageUrls.urlFor(id),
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

    if (dto.names !== undefined && dto.namesPatch !== undefined) {
      throw new BadRequestException(
        "Send either names (replaces the list) or namesPatch (changes single names), not both.",
      );
    }
    if (dto.statuses !== undefined && dto.statusesPatch !== undefined) {
      throw new BadRequestException(
        "Send either statuses (replaces the list) or statusesPatch (changes single status changes), not both.",
      );
    }
    const patchedNames =
      dto.namesPatch !== undefined
        ? namesFromPatch(entity.names, dto.namesPatch)
        : undefined;
    const patchedStatuses =
      dto.statusesPatch !== undefined
        ? statusesFromPatch(entity.statuses, dto.statusesPatch)
        : undefined;
    const nameInputs = patchedNames?.inputs ?? dto.names;
    const statusInputs = patchedStatuses?.inputs ?? dto.statuses;

    const mainName = dto.name ?? entity.name;
    const names =
      nameInputs !== undefined
        ? await prepareNames(tx, projectId, mainName, nameInputs, {
            stored: entity.names,
            keepAsStored: patchedNames?.untouched,
          })
        : undefined;
    if (dto.name !== undefined && names === undefined) {
      assertMainNameNotAnOtherName(dto.name, entity.names);
    }
    const statuses =
      statusInputs !== undefined
        ? await prepareStatuses(tx, projectId, entity.id, statusInputs, {
            keepAsStored: patchedStatuses?.untouched,
          })
        : undefined;

    if (dto.name !== undefined) {
      data.name = dto.name;
      // A free address depends on every record's slug, hidden ones too, so
      // a restricted writer's rename keeps the entity's address; see
      // assertNameAvailable.
      if (!writer.restricted) {
        data.slug = await uniqueEntitySlug(tx, projectId, dto.name, entity.id);
      }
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
    if (names !== undefined) {
      await writeNames(tx, entity.id, names);
      await noteHiddenEndsLost(tx, writer, {
        projectId,
        character: entity,
        before: entity.names,
        playerUserId: audit ? actorUserId(audit) : null,
      });
    }
    if (statuses !== undefined) {
      await writeStatuses(tx, entity.id, statuses);
    }
    await writeKnowledge(tx, projectId, "entity", entity.id, dto.knowledge);
    await writeListKnowledge(
      tx,
      projectId,
      "name",
      entity.id,
      nameInputs ?? [],
    );
    await writeListKnowledge(
      tx,
      projectId,
      "status",
      entity.id,
      statusInputs ?? [],
    );

    if (dto.tags !== undefined) {
      const tagIds = await resolveTagNames(tx, ledger, projectId, dto.tags);
      await tx.entityTag.deleteMany({ where: { entityId: entity.id } });
      if (tagIds.length) {
        await tx.entityTag.createMany({
          data: tagIds.map((tagId) => ({
            projectId,
            entityId: entity.id,
            tagId,
          })),
          skipDuplicates: true,
        });
      }
    }

    if (dto.character) {
      const charData = await this.characterData(
        tx,
        projectId,
        dto.character,
        entity.character?.customFields,
        kind,
        writer,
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
        kind,
        writer,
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
        kind,
        writer,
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
    return entity;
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

      // Scenes this was the main location of get their next one as main.
      const mainOf = await tx.scene.findMany({
        where: { locationId: entity.id },
        select: { id: true },
      });
      // A journey needs a destination, so journeys arriving here end with
      // it: the delete leaves their events at no place, and their
      // travelled-from places go too (captured as pointers, see
      // journeysArrivingAt).
      await tx.timelineEvent.updateMany({
        where: { locationId: entity.id, travelledFromId: { not: null } },
        data: { travelledFromId: null },
      });
      await tx.entity.delete({ where: { id: entity.id } });

      const operationId = await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Entity",
        targetId: entity.id,
        before,
        opensOperation: mainOf.length > 0,
      });
      await promoteAfterDelete(
        tx,
        ledger,
        projectId,
        mainOf.map((scene) => scene.id),
        operationId,
      );
    });
  }
}
