import { ConflictException, Injectable } from "@nestjs/common";
import {
  formulaLinkReads,
  referenceKey,
  rewriteTargets,
  sideLabel,
  splitTarget,
} from "@loreum/references";
import {
  QUEST_REF_TARGET,
  type BuiltInEntityType,
  type CreateQuestRequest,
  type FieldDefinition,
  type QuestImportItem,
  type QuestImportLeftBehind,
  type QuestImportResult,
  type QuestStatus,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import {
  AuditLedgerService,
  compareLockOrder,
} from "../audit/audit-ledger.service";
import type { AuditContext } from "../audit/audit.types";
import {
  lockRecords,
  type RecordSnapshot,
  type Tx,
} from "../audit/record-snapshot";
import { BUILT_IN_TYPE_PLURALS } from "../common/utils/built-in-entity-type";
import {
  describeFields,
  fieldSchemaJson,
  linkedIds,
  mapLinkValues,
  readFieldSchema,
} from "../entity-field-schemas/field-schema";
import { loadLinkedRecords } from "../entity-field-schemas/linked-records";
import { EntityTypesService } from "../entity-types/entity-types.service";
import { withoutMarkers } from "../sections/section-text";
import { inRewriteBatches } from "../prisma/batches";
import { PrismaService } from "../prisma/prisma.service";
import {
  interpret,
  loadPrefixes,
  parentheticalAlias,
  resolveTargets,
  type SourceModel,
} from "../references/reference-index";
import { rewriteSources } from "../references/reference-rewrite";
import { Visibility } from "../world-access/visibility";
import { QUEST_FIELD_LIMITS } from "./field-limits";
import { assertWorldHasQuests } from "./linked-records";
import { QuestsService } from "./quests.service";

/** The statuses of the 5e template's Quests type, as quest statuses. */
const STATUSES: Readonly<Record<string, QuestStatus>> = {
  rumored: "PLANNED",
  active: "ACTIVE",
  completed: "COMPLETED",
  failed: "FAILED",
  abandoned: "ABANDONED",
};

/** The fields the 5e template gives its Quests type, as they were made. */
const TEMPLATE_FIELDS: readonly Pick<
  FieldDefinition,
  "key" | "type" | "entityTypeId"
>[] = [
  { key: "status", type: "select" },
  { key: "quest_giver", type: "entity_ref", entityTypeId: "CHARACTER" },
  { key: "location", type: "entity_ref", entityTypeId: "LOCATION" },
  { key: "reward", type: "text" },
  { key: "recommended_level", type: "text" },
];

const recordSelect = {
  id: true,
  name: true,
  secret: true,
  summary: true,
  description: true,
  backstory: true,
  secrets: true,
  notes: true,
  imageUrl: true,
  item: { select: { fields: true } },
  textSections: { select: { body: true }, orderBy: { createdAt: "asc" } },
  names: {
    select: { name: true, secret: true },
    orderBy: { position: "asc" },
  },
  statuses: { select: { status: true }, orderBy: { position: "asc" } },
  entityTags: {
    select: { tag: { select: { name: true } } },
    orderBy: { tag: { name: "asc" } },
  },
  sourceRelationships: {
    select: {
      label: true,
      targetLabel: true,
      targetEntity: { select: { name: true } },
    },
    orderBy: { id: "asc" },
  },
  targetRelationships: {
    select: {
      label: true,
      targetLabel: true,
      sourceEntity: { select: { name: true } },
    },
    orderBy: { id: "asc" },
  },
  timelineEventEntities: {
    select: { timelineEvent: { select: { name: true } } },
  },
  loreArticleEntities: { select: { loreArticle: { select: { title: true } } } },
  sceneCharacters: { select: { scene: { select: { title: true } } } },
  plotPointEntities: { select: { plotPoint: { select: { title: true } } } },
  mapPlacements: { select: { map: { select: { name: true } } } },
  _count: { select: { gallery: true } },
} satisfies Prisma.EntitySelect;

type OldRecord = Prisma.EntityGetPayload<{ select: typeof recordSelect }>;

interface OldType {
  id: string;
  name: string;
  slug: string;
  schema: FieldDefinition[];
}

/** Another type of entity that has custom fields. */
interface FieldOwner {
  model: "EntityFieldSchema" | "ItemType";
  /** The built-in type, or the custom type's id. */
  id: string;
  name: string;
  schema: FieldDefinition[];
}

/** Another record that changes: its links, its field values, or both. */
interface ChangedRecord {
  model: SourceModel;
  id: string;
  /** For an entity: the type whose fields its values follow. */
  owner?: FieldOwner;
}

/** What a move does, worked out from the world as it is now. */
interface ImportPlan {
  type: OldType;
  records: OldRecord[];
  items: QuestImportItem[];
  requests: Map<string, CreateQuestRequest>;
  /** Types with a field that refers to the old type. */
  owners: FieldOwner[];
  /** Written link targets that name a moved record, and what they become. */
  targets: Map<string, LinkRewrite>;
  changed: ChangedRecord[];
  fields: string[];
  lostReferences: string[];
  brokenFormulas: string[];
}

interface LinkRewrite {
  target: string;
  /** What an unlabelled link showed, when the new target would show something else. */
  label: string | null;
}

/**
 * Moves the records of the 5e template's old Quests type to quests of their
 * own, points fields and links at them, and deletes the type. The move is
 * one ledger batch, so undoing its entry brings back the type, its records,
 * and everything that referred to them.
 */
@Injectable()
export class QuestImportService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private entityTypes: EntityTypesService,
    private quests: QuestsService,
  ) {}

  /** What a move would do; changes nothing. */
  async preview(projectId: string): Promise<QuestImportResult> {
    await assertWorldHasQuests(this.prisma, projectId);
    const plan = await planImport(this.prisma, projectId);
    if (!plan) {
      return {
        dryRun: true,
        type: null,
        quests: [],
        fields: [],
        changedRecords: 0,
        lostReferences: [],
        brokenFormulas: [],
      };
    }
    return report(plan, null);
  }

  async run(
    projectId: string,
    audit: AuditContext,
  ): Promise<{ result: QuestImportResult; historyEntryId: string | null }> {
    return this.auditLedger.batch(
      projectId,
      audit,
      () => this.move(projectId, audit),
      // Links are rewritten by name, so no record may be renamed meanwhile.
      { lockRenames: true },
    );
  }

  private move(
    projectId: string,
    audit: AuditContext,
  ): Promise<QuestImportResult> {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      const planned = async () => {
        const plan = await planImport(tx, projectId);
        if (plan) return plan;
        throw new ConflictException(
          "This world has no old Quests type to move.",
        );
      };

      // Every record the plan reads is locked, in the order every
      // multi-record write uses, and then planned again, so an edit that
      // committed in between is part of the move. A new plan can name more
      // records, so this repeats until all of a plan's records are locked.
      const before = new Map<string, RecordSnapshot | null>();
      const locked = new Set<string>();
      const lock = async (plan: ImportPlan): Promise<boolean> => {
        const changing = new Set([...plan.owners, ...plan.changed].map(keyOf));
        const waiting = [
          ...plan.owners,
          ...plan.changed,
          ...plan.records.map(({ id }) => ({ model: "Entity" as const, id })),
          { model: "ItemType" as const, id: plan.type.id },
        ]
          .filter((record) => {
            const key = keyOf(record);
            return !locked.has(key) || (changing.has(key) && !before.has(key));
          })
          .sort((a, b) =>
            compareLockOrder(
              { targetModel: a.model, targetId: a.id },
              { targetModel: b.model, targetId: b.id },
            ),
          );
        await lockRecords(
          tx,
          waiting.map((record) => ({ projectId, ...targetOf(record) })),
        );
        const updating = waiting.filter((record) =>
          changing.has(keyOf(record)),
        );
        const snapshots = await ledger.captureAll(
          projectId,
          updating.map(targetOf),
        );
        updating.forEach((record, index) => {
          before.set(keyOf(record), snapshots[index]!);
        });
        for (const record of waiting) locked.add(keyOf(record));
        // No record can be given the old type from here on: that writes a
        // foreign key to this row.
        await tx.$queryRaw`SELECT 1 FROM "item_types" WHERE "id" = ${plan.type.id} FOR UPDATE`;
        return waiting.length > 0;
      };
      let plan = await planned();
      while (await lock(plan)) plan = await planned();
      const updated = (record: MovedTarget) =>
        ledger.record({
          projectId,
          operation: "UPDATE",
          model: record.model,
          targetId: record.id,
          before: before.get(keyOf(record)) ?? null,
        });

      const quests = new Map<string, { id: string; slug: string }>();
      for (const [entityId, request] of plan.requests) {
        const { quest } = await this.quests.create(projectId, request, audit);
        quests.set(entityId, quest);
      }
      for (const owner of plan.owners) {
        await writeSchema(
          tx,
          projectId,
          owner,
          referringToQuests(owner.schema, plan.type.id),
        );
        await updated(owner);
      }
      for (const batch of inRewriteBatches(plan.changed)) {
        await rewriteSources(tx, batch, (_record, _field, text) =>
          rewriteText(text, plan.targets),
        );
        for (const record of batch) {
          await rewriteValues(tx, record, plan.type.id, quests);
        }
        await ledger.recordAll({
          projectId,
          targets: batch.map(targetOf),
          before: batch.map((record) => before.get(keyOf(record)) ?? null),
          operationId: undefined,
        });
      }
      await this.entityTypes.delete(
        projectId,
        plan.type.slug,
        { entities: "delete" },
        audit,
      );
      return report(plan, quests);
    });
  }
}

interface MovedTarget {
  model: SourceModel | FieldOwner["model"];
  id: string;
}

const keyOf = ({ model, id }: MovedTarget) => `${model}:${id}`;
const targetOf = ({ model, id }: MovedTarget) => ({ model, targetId: id });

function report(
  plan: ImportPlan,
  /** The new quests by their record's id; null in a dry run. */
  quests: ReadonlyMap<string, { slug: string }> | null,
): QuestImportResult {
  return {
    dryRun: quests === null,
    type: { name: plan.type.name, slug: plan.type.slug },
    quests: plan.items.map((item) => ({
      ...item,
      questSlug: quests?.get(item.entityId)?.slug ?? null,
    })),
    fields: plan.fields,
    changedRecords: plan.changed.length,
    lostReferences: plan.lostReferences,
    brokenFormulas: plan.brokenFormulas,
  };
}

// ── Planning ─────────────────────────────────────────────────────────────

/** What a move does; null when the world has no old Quests type. */
async function planImport(
  db: Tx,
  projectId: string,
): Promise<ImportPlan | null> {
  const types = await db.itemType.findMany({
    where: { projectId },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      slug: true,
      fieldSchema: true,
      _count: { select: { items: true } },
    },
  });
  const recognised = types.filter((type) =>
    isTemplateQuestsType(type.slug, readFieldSchema(type.fieldSchema)),
  );
  // An empty type is moved too: its fields and those that refer to it would
  // otherwise keep pointing away from the Quests page.
  const old = recognised.find((type) => type._count.items > 0) ?? recognised[0];
  if (!old) return null;
  const type: OldType = {
    id: old.id,
    name: old.name,
    slug: old.slug,
    schema: readFieldSchema(old.fieldSchema),
  };
  const records = await db.entity.findMany({
    where: { projectId, item: { itemTypeId: type.id } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: recordSelect,
  });
  const targets = await linkRewrites(db, projectId, records);
  const comments = await commentCounts(db, projectId, records);

  const items: QuestImportItem[] = [];
  const requests = new Map<string, CreateQuestRequest>();
  for (const record of records) {
    const values = await questValues(db, projectId, type, record);
    const text = (parts: (string | null)[]) =>
      rewriteText(parts.filter((part) => part?.trim()).join("\n\n"), targets);
    requests.set(record.id, {
      name: record.name,
      summary: text([
        record.summary,
        withoutMarkers(record.description),
        withoutMarkers(record.backstory),
      ]),
      // Players can read a quest's summary, so secret sections go here.
      notes: text([
        record.secrets,
        withoutMarkers(record.notes),
        ...record.textSections.map((section) => section.body),
      ]),
      shownToPlayers: !record.secret,
      ...values.request,
    });
    items.push({
      entityId: record.id,
      name: record.name,
      questSlug: null,
      status: values.request.status,
      shownToPlayers: !record.secret,
      leftBehind: leftBehind(
        record,
        comments.get(record.id) ?? 0,
        values.fields,
      ),
    });
  }

  const owners = await fieldOwners(db, projectId, types, type.id);
  const moved = new Set(records.map((record) => record.id));
  const values = await valuesReferringTo(db, projectId, owners, type.id, moved);
  const changed = new Map<string, ChangedRecord>(
    values.changed.map((record) => [keyOf(record), record]),
  );
  for (const source of await linkSources(db, projectId, targets, moved)) {
    if (!changed.has(keyOf(source))) changed.set(keyOf(source), source);
  }

  return {
    type,
    records,
    items,
    requests,
    owners: owners.filter((owner) => refersTo(owner.schema, type.id)),
    targets,
    changed: [...changed.values()],
    fields: owners.flatMap((owner) => fieldsReferringTo(owner, type.id)),
    lostReferences: values.lost,
    brokenFormulas: owners.flatMap((owner) => [
      ...new Set(
        formulaLinkReads(owner.schema)
          .filter((read) => read.entityTypeId === type.id)
          .map((read) => `${owner.name}: ${read.label}`),
      ),
    ]),
  };
}

/**
 * Whether a custom type is the 5e template's Quests type. A renamed type is
 * known by having all of the template's fields; one with fields removed, by
 * its slug and the two fields that set quests apart. A type an author made
 * and called Quests is neither.
 */
function isTemplateQuestsType(
  slug: string,
  schema: readonly FieldDefinition[],
): boolean {
  const has = ({ key, type, entityTypeId }: (typeof TEMPLATE_FIELDS)[number]) =>
    schema.some(
      (field) =>
        field.key === key &&
        field.type === type &&
        field.entityTypeId === entityTypeId,
    );
  if (TEMPLATE_FIELDS.every(has)) return true;
  return (
    /^quests(-\d+)?$/.test(slug) &&
    TEMPLATE_FIELDS.filter(
      ({ key }) => key === "status" || key === "quest_giver",
    ).every(has)
  );
}

/** A record's field values as a quest's details, and the ones that don't fit. */
async function questValues(
  db: Tx,
  projectId: string,
  type: OldType,
  record: OldRecord,
): Promise<{
  request: { status: QuestStatus } & Partial<CreateQuestRequest>;
  fields: QuestImportLeftBehind["fields"];
}> {
  const values = (record.item?.fields ?? {}) as Record<string, unknown>;
  const { entities, links } = await loadLinkedRecords(
    db,
    projectId,
    type.schema,
    linkedIds(type.schema, values),
    Visibility.all(),
  );
  const request: { status: QuestStatus } & Partial<CreateQuestRequest> = {
    status: "PLANNED",
  };
  /** Moves a value to the quest; false when it doesn't fit there. */
  const carry = (key: string, value: unknown): boolean => {
    if (typeof value !== "string") return false;
    switch (key) {
      case "status": {
        const status = STATUSES[value.trim().toLowerCase()];
        if (status) request.status = status;
        return status !== undefined;
      }
      case "quest_giver":
        if (entities.get(value)?.type !== "CHARACTER") return false;
        request.giverId = value;
        return true;
      case "location":
        if (entities.get(value)?.type !== "LOCATION") return false;
        request.locationId = value;
        return true;
      case "reward":
        if (value.length > QUEST_FIELD_LIMITS.reward) return false;
        request.reward = value;
        return true;
      case "recommended_level":
        if (value.length > QUEST_FIELD_LIMITS.recommendedLevel) return false;
        request.recommendedLevel = value;
        return true;
      default:
        return false;
    }
  };
  const fields: QuestImportLeftBehind["fields"] = [];
  for (const field of describeFields(type.schema, values, entities, {
    links,
  })) {
    if (carry(field.key, field.value) || !field.display) continue;
    // A link to a record that is gone has nothing to lose.
    if (field.type === "entity_ref" && !field.entity) continue;
    fields.push({ label: field.label, value: field.display });
  }
  return { request, fields };
}

function leftBehind(
  record: OldRecord,
  comments: number,
  fields: QuestImportLeftBehind["fields"],
): QuestImportLeftBehind {
  const relationship = (
    row: { label: string; targetLabel: string | null },
    side: "source" | "target",
    other: string,
  ) => {
    // Older relationships have no label on their target's side.
    const label = sideLabel(row, side);
    return label ? `${label}: ${other}` : `${other}: ${row.label}`;
  };
  return {
    images: record._count.gallery || (record.imageUrl ? 1 : 0),
    tags: record.entityTags.map(({ tag }) => tag.name),
    relationships: [
      ...record.sourceRelationships.map((row) =>
        relationship(row, "source", row.targetEntity.name),
      ),
      ...record.targetRelationships.map((row) =>
        relationship(row, "target", row.sourceEntity.name),
      ),
    ],
    otherNames: record.names.map(({ name }) => name),
    statusChanges: record.statuses.map(({ status }) => status),
    listedIn: [
      ...record.timelineEventEntities.map(({ timelineEvent }) => ({
        kind: "event" as const,
        name: timelineEvent.name,
      })),
      ...record.loreArticleEntities.map(({ loreArticle }) => ({
        kind: "article" as const,
        name: loreArticle.title,
      })),
      ...record.sceneCharacters.map(({ scene }) => ({
        kind: "scene" as const,
        name: scene.title ?? "Untitled scene",
      })),
      ...record.plotPointEntities.map(({ plotPoint }) => ({
        kind: "plot point" as const,
        name: plotPoint.title,
      })),
      ...record.mapPlacements.map(({ map }) => ({
        kind: "map" as const,
        name: map.name,
      })),
    ],
    comments,
    fields,
  };
}

async function commentCounts(
  db: Tx,
  projectId: string,
  records: readonly OldRecord[],
): Promise<Map<string, number>> {
  const rows = await db.comment.groupBy({
    by: ["targetId"],
    where: {
      projectId,
      targetModel: "Entity",
      targetId: { in: records.map((record) => record.id) },
      deletedAt: null,
    },
    _count: { _all: true },
  });
  return new Map(rows.map((row) => [row.targetId, row._count._all]));
}

// ── Fields that refer to the old type ────────────────────────────────────

/** The world's other types with fields, built-in ones first. */
async function fieldOwners(
  db: Tx,
  projectId: string,
  itemTypes: readonly { id: string; name: string; fieldSchema: unknown }[],
  oldTypeId: string,
): Promise<FieldOwner[]> {
  const builtIn = await db.entityFieldSchema.findMany({
    where: { projectId },
    orderBy: { entityType: "asc" },
  });
  return [
    ...builtIn.map((row) => ({
      model: "EntityFieldSchema" as const,
      id: row.entityType,
      name:
        BUILT_IN_TYPE_PLURALS[row.entityType as BuiltInEntityType] ??
        row.entityType,
      schema: readFieldSchema(row.fieldSchema),
    })),
    ...itemTypes
      .filter((type) => type.id !== oldTypeId)
      .map((type) => ({
        model: "ItemType" as const,
        id: type.id,
        name: type.name,
        schema: readFieldSchema(type.fieldSchema),
      })),
  ];
}

function refersTo(schema: readonly FieldDefinition[], typeId: string): boolean {
  return schema.some(
    (field) =>
      field.entityTypeId === typeId ||
      field.columns?.some((column) => column.entityTypeId === typeId),
  );
}

function fieldsReferringTo(owner: FieldOwner, typeId: string): string[] {
  return owner.schema.flatMap((field) => [
    ...(field.entityTypeId === typeId ? [`${owner.name}: ${field.label}`] : []),
    ...(field.columns ?? [])
      .filter((column) => column.entityTypeId === typeId)
      .map((column) => `${owner.name}: ${field.label}, ${column.label}`),
  ]);
}

function referringToQuests(
  schema: readonly FieldDefinition[],
  typeId: string,
): FieldDefinition[] {
  const retarget = <T extends { entityTypeId?: string }>(link: T): T =>
    link.entityTypeId === typeId
      ? { ...link, entityTypeId: QUEST_REF_TARGET }
      : link;
  return schema.map((field) => ({
    ...retarget(field),
    ...(field.columns && { columns: field.columns.map(retarget) }),
  }));
}

/**
 * Written straight to the row: saving a type through its service refuses a
 * formula that reads the old type, which the move reports instead.
 */
async function writeSchema(
  db: Tx,
  projectId: string,
  owner: FieldOwner,
  schema: readonly FieldDefinition[],
): Promise<void> {
  const data = { fieldSchema: fieldSchemaJson(schema) };
  if (owner.model === "ItemType") {
    await db.itemType.update({ where: { id: owner.id }, data });
    return;
  }
  const entityType = owner.id as BuiltInEntityType;
  await db.entityFieldSchema.update({
    where: { projectId_entityType: { projectId, entityType } },
    data,
  });
}

const valueSelect = {
  id: true,
  name: true,
  character: { select: { customFields: true } },
  location: { select: { customFields: true } },
  organization: { select: { customFields: true } },
  item: { select: { fields: true } },
} satisfies Prisma.EntitySelect;

type ValueRow = Prisma.EntityGetPayload<{ select: typeof valueSelect }>;

function valuesOf(row: ValueRow): Record<string, unknown> {
  const values =
    row.character?.customFields ??
    row.location?.customFields ??
    row.organization?.customFields ??
    row.item?.fields;
  return (values ?? {}) as Record<string, unknown>;
}

/**
 * The entities whose link values name a moved record: `changed` through a
 * field for the old type, and `lost` through a field for any record, as
 * "Mira: Rival".
 */
async function valuesReferringTo(
  db: Tx,
  projectId: string,
  owners: readonly FieldOwner[],
  typeId: string,
  moved: ReadonlySet<string>,
): Promise<{ changed: ChangedRecord[]; lost: string[] }> {
  const changed: ChangedRecord[] = [];
  const lost: string[] = [];
  for (const owner of owners) {
    const linkFields = owner.schema.filter((field) =>
      [field, ...(field.columns ?? [])].some(
        (link) =>
          link.type === "entity_ref" &&
          (link.entityTypeId === undefined || link.entityTypeId === typeId),
      ),
    );
    if (!linkFields.length) continue;
    const rows = await db.entity.findMany({
      where: {
        projectId,
        ...(owner.model === "ItemType"
          ? { item: { itemTypeId: owner.id } }
          : { type: owner.id as BuiltInEntityType }),
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: valueSelect,
    });
    for (const row of rows) {
      const values = valuesOf(row);
      let follows = false;
      for (const field of linkFields) {
        let loses = false;
        mapLinkValues(
          [field],
          { [field.key]: values[field.key] },
          (id, target) => {
            if (moved.has(id) && target === typeId) follows = true;
            if (moved.has(id) && target === undefined) loses = true;
            return id;
          },
        );
        if (loses) lost.push(`${row.name}: ${field.label}`);
      }
      if (follows) changed.push({ model: "Entity", id: row.id, owner });
    }
  }
  return { changed, lost };
}

/** Points an entity's values of fields for the old type at the quests. */
async function rewriteValues(
  db: Tx,
  record: ChangedRecord,
  typeId: string,
  quests: ReadonlyMap<string, { id: string }>,
): Promise<void> {
  if (!record.owner) return;
  const row = await db.entity.findUniqueOrThrow({
    where: { id: record.id },
    select: valueSelect,
  });
  const values = mapLinkValues(
    record.owner.schema,
    valuesOf(row),
    (id, target) => (target === typeId ? (quests.get(id)?.id ?? id) : id),
  ) as Prisma.InputJsonObject;
  await db.entity.update({
    where: { id: record.id },
    data: {
      updatedAt: new Date(),
      ...(row.character && {
        character: { update: { customFields: values } },
      }),
      ...(row.location && { location: { update: { customFields: values } } }),
      ...(row.organization && {
        organization: { update: { customFields: values } },
      }),
      ...(row.item && { item: { update: { fields: values } } }),
    },
  });
}

// ── Links in text ────────────────────────────────────────────────────────

/** The keys a link can name a record by, besides its other names. */
function mainKeys(name: string): string[] {
  const alias = parentheticalAlias(name);
  return [referenceKey(name), ...(alias ? [referenceKey(alias)] : [])];
}

/** References whose written target may name one of `keys`, with any prefix. */
const referencesTo = (projectId: string, keys: string[]) =>
  ({
    projectId,
    OR: [{ targetKey: { in: keys } }, { nameKey: { in: keys } }],
  }) satisfies Prisma.ContentReferenceWhereInput;

/**
 * What the links that name a moved record become. A link by the record's
 * bare name already names the quest, so it isn't listed. A link with the
 * type's prefix gets the prefix Quest. A quest has no other names, so a link
 * by one names the quest and keeps showing the other name.
 */
async function linkRewrites(
  db: Tx,
  projectId: string,
  records: readonly OldRecord[],
): Promise<Map<string, LinkRewrite>> {
  const byId = new Map(records.map((record) => [record.id, record]));
  const keys = records.flatMap((record) => [
    ...mainKeys(record.name),
    ...record.names.map(({ name }) => referenceKey(name)),
  ]);
  const written = await db.contentReference.findMany({
    where: referencesTo(projectId, keys),
    distinct: ["target"],
    select: { target: true },
  });
  const prefixes = await loadPrefixes(db, projectId);
  const resolved = await resolveTargets(
    db,
    projectId,
    written.map(({ target }) => target),
    { includeSecretNames: true, includeQuests: true },
  );
  const rewrites = new Map<string, LinkRewrite>();
  for (const [target, resolution] of resolved) {
    if (resolution.status !== "resolved") continue;
    const record = byId.get(resolution.target.id);
    if (!record) continue;
    const { key, matcher } = interpret(target, prefixes);
    const name = matcher ? splitTarget(target).name : target;
    const prefix = matcher ? "Quest:" : "";
    if (mainKeys(record.name).includes(key)) {
      if (matcher) {
        rewrites.set(target, { target: `${prefix}${name}`, label: null });
      }
      continue;
    }
    // Naming the quest here would tell readers whose secret name this is.
    const secret = record.names.some(
      (other) => other.secret && referenceKey(other.name) === key,
    );
    if (secret) continue;
    rewrites.set(target, { target: `${prefix}${record.name}`, label: name });
  }
  return rewrites;
}

/** The records, other than the moved ones, whose text has a link to rewrite. */
async function linkSources(
  db: Tx,
  projectId: string,
  targets: ReadonlyMap<string, LinkRewrite>,
  moved: ReadonlySet<string>,
): Promise<ChangedRecord[]> {
  if (!targets.size) return [];
  const rows = await db.contentReference.findMany({
    where: { projectId, target: { in: [...targets.keys()] } },
    distinct: ["sourceModel", "sourceId"],
    select: { sourceModel: true, sourceId: true },
  });
  return rows
    .filter((row) => !moved.has(row.sourceId))
    .map((row) => ({
      model: row.sourceModel as SourceModel,
      id: row.sourceId,
    }));
}

function rewriteText(
  text: string,
  targets: ReadonlyMap<string, LinkRewrite>,
): string {
  return rewriteTargets(text, (link) => {
    const rewrite = targets.get(link.target);
    if (!rewrite) return null;
    return rewrite.label !== null && link.label === null
      ? `${rewrite.target}|${rewrite.label}`
      : rewrite.target;
  });
}
