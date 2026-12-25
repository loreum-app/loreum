import { ConflictException } from "@nestjs/common";
import { partNouns, type WorkFormat } from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import { slugify } from "../common/utils/slug";
import { PLAIN_PROJECT_SETTINGS } from "../projects/plain-settings";
import { WORLD_COPY_MODELS } from "../prisma/world-copy";
import {
  removedBefore,
  rememberReaders,
  reportWithoutReaders,
  type SectionRecord,
} from "../sections/removed-sections";
import { SECTION_SOURCE } from "../sections/section-reads";
import { isSectionModel } from "../sections/section-text";
import { GRANT_TARGET_COLUMNS } from "../world-access/world-knowledge";
import { digestsById } from "./section-digests";
import { digestOf, excerptOf, textDigest } from "./view-text";
import { loadStatusCalendar } from "../entities/entity-statuses";
import {
  calendarSelect,
  eventDatesSelect,
  lastDateOf,
  startOf,
  statusCalendarOf,
  type EventDates,
} from "../timeline/era-calendar";
import type { RewrittenDate } from "../timeline/calendar-dates";
import {
  DATE_LABELS,
  fitDates,
  holdDates,
  withCountingDates,
  withoutUnneededDates,
  writtenDateLabel,
  writtenDatesIn,
} from "./written-dates";

/**
 * Row-level snapshots of the records the audit ledger tracks, and the
 * reversal of a recorded change from those snapshots.
 *
 * A snapshot holds the raw rows of one record (its main row, 1:1 extension and
 * the join rows it owns), the rows of OTHER records that deleting it removes by
 * cascade, and the pointers other rows hold to it that a delete sets to null.
 * That is exactly what is needed to put a deleted record back, or to write an
 * earlier state back over an updated one.
 */

export type Tx = Prisma.TransactionClient;
type Row = Record<string, unknown>;

export type LedgerModel =
  | "Entity"
  | "Relationship"
  | "LoreArticle"
  | "LoreCategory"
  | "TimelineEvent"
  | "Era"
  | "Plotline"
  | "PlotPoint"
  | "PlotStructure"
  | "Work"
  | "Chapter"
  | "Scene"
  | "ItemType"
  | "Tag"
  | "StyleGuide"
  | "EntityFieldSchema"
  | "BuiltInTypeAppearance"
  | "Map"
  | "Quest"
  | "Conversation"
  | "Project"
  | OutlineModel;

/**
 * The order of a parent's children, recorded as one ledger entry per reorder
 * so one undo restores the whole previous order. Targeted at the parent:
 * WorkOutline at a work (its chapter order and which chapter each scene is in,
 * in what position), PlotlineOutline at a plotline (its plot point order),
 * LoreCategoryOrder at a project (its lore category order).
 * Snapshots hold only the ordering columns, so undoing a reorder never touches
 * titles or prose edited since.
 */
export type OutlineModel =
  "WorkOutline" | "PlotlineOutline" | "LoreCategoryOrder";

export function isOutlineModel(model: string): model is OutlineModel {
  return (
    model === "WorkOutline" ||
    model === "PlotlineOutline" ||
    model === "LoreCategoryOrder"
  );
}

export type Table =
  | "project"
  | "styleGuide"
  | "entityFieldSchema"
  | "builtInTypeAppearance"
  | "tag"
  | "itemType"
  | "map"
  | "mapLayer"
  | "mapRegion"
  | "mapRegionShape"
  | "mapPlacement"
  | "mapRoute"
  | "era"
  | "entity"
  | "character"
  | "location"
  | "organization"
  | "item"
  | "image"
  | "entityImage"
  | "relationship"
  | "entityTag"
  | "timelineEvent"
  | "timelineEventEntity"
  | "entityName"
  | "entityStatus"
  | "entityFormerSlug"
  | "loreCategory"
  | "loreArticle"
  | "loreArticleEntity"
  | "loreArticleTag"
  | "textSection"
  | "plotline"
  | "plotStructure"
  | "work"
  | "chapter"
  | "scene"
  | "sceneCharacter"
  | "sceneSetting"
  | "sceneArc"
  | "plotPoint"
  | "plotPointEntity"
  | "conversation"
  | "conversationLine"
  | "quest"
  | "questNode"
  | "questNodeCharacter"
  | "questPath"
  | "knowledgeGrant";

export type TableRows = Partial<Record<Table, Row[]>>;

/** A pointer another row held to the record, as it was before a delete. */
export interface PointerRestore {
  table: Table;
  /** Values of the table's single-column key for the rows that pointed here. */
  keys: string[];
  field: string;
  value: string;
  /** What the field holds right after the delete (null for ON DELETE SET NULL). */
  expect: string | null;
  /** Other fields a row must hold for the pointer to be put back. */
  when?: Record<string, string | number | null>;
}

export interface RecordSnapshot {
  model: LedgerModel;
  targetId: string;
  rows: TableRows;
  cascade: TableRows;
  pointers: PointerRestore[];
  /** Display names of records referenced by the rows, keyed by id. */
  labels: Record<string, string>;
  /**
   * Outline entries only: the order right after the change. An undo restores
   * `rows` only while the stored order still matches this exactly.
   */
  expectedRows?: TableRows;
  /**
   * Updates of quests and conversations only: the keys of the rows the change
   * added, by owned set. For a set listed here, `rows` holds only the rows the
   * change altered or removed, and an undo leaves the set's other rows alone.
   */
  addedKeys?: TableRows;
}

export interface RecordRef {
  projectId: string;
  model: LedgerModel;
  targetId: string;
}

// Parents before children; restoring inserts tables in this order.
const INSERT_ORDER: Table[] = [
  "project",
  "styleGuide",
  "entityFieldSchema",
  "builtInTypeAppearance",
  "tag",
  "itemType",
  "era",
  "entity",
  "character",
  "location",
  "organization",
  "item",
  "map",
  // Before what can be on a layer.
  "mapLayer",
  "mapRegion",
  "mapRegionShape",
  "mapPlacement",
  "relationship",
  "entityTag",
  "entityImage",
  "timelineEvent",
  "timelineEventEntity",
  // After timelineEvent: a journey's route refers to its event.
  "mapRoute",
  "entityName",
  "entityStatus",
  "entityFormerSlug",
  "loreCategory",
  "loreArticle",
  "loreArticleEntity",
  "loreArticleTag",
  // After every record whose text can hold a section.
  "textSection",
  "plotline",
  "plotStructure",
  "work",
  "chapter",
  "scene",
  "sceneCharacter",
  "sceneSetting",
  "sceneArc",
  "plotPoint",
  "plotPointEntity",
  "conversation",
  "conversationLine",
  // After chapter, entity, and timelineEvent, which its cards link to.
  "quest",
  "questNode",
  "questNodeCharacter",
  "questPath",
  // After everything a grant can be about.
  "knowledgeGrant",
];

const TABLE_KEY: Record<Table, string[]> = {
  project: ["id"],
  styleGuide: ["projectId"],
  entityFieldSchema: ["projectId", "entityType"],
  builtInTypeAppearance: ["projectId", "entityType"],
  tag: ["id"],
  itemType: ["id"],
  map: ["id"],
  mapLayer: ["id"],
  mapRegion: ["id"],
  mapRegionShape: ["id"],
  mapPlacement: ["mapId", "entityId"],
  mapRoute: ["id"],
  era: ["id"],
  entity: ["id"],
  character: ["entityId"],
  location: ["entityId"],
  organization: ["entityId"],
  item: ["entityId"],
  image: ["id"],
  entityImage: ["entityId", "imageId"],
  relationship: ["id"],
  entityTag: ["entityId", "tagId"],
  timelineEvent: ["id"],
  timelineEventEntity: ["timelineEventId", "entityId"],
  entityName: ["id"],
  entityStatus: ["id"],
  entityFormerSlug: ["id"],
  loreCategory: ["id"],
  loreArticle: ["id"],
  loreArticleEntity: ["loreArticleId", "entityId"],
  loreArticleTag: ["loreArticleId", "tagId"],
  textSection: ["id"],
  plotline: ["id"],
  plotStructure: ["id"],
  work: ["id"],
  chapter: ["id"],
  scene: ["id"],
  sceneCharacter: ["sceneId", "entityId"],
  sceneSetting: ["sceneId", "entityId"],
  sceneArc: ["sceneId", "plotlineId"],
  plotPoint: ["id"],
  plotPointEntity: ["plotPointId", "entityId"],
  conversation: ["id"],
  conversationLine: ["id"],
  quest: ["id"],
  questNode: ["id"],
  questNodeCharacter: ["nodeId", "entityId"],
  questPath: ["id"],
  knowledgeGrant: ["id"],
};

/** Tables whose rows hold a copy of their world's projectId. */
const WORLD_COPY_TABLES = new Set<Table>(WORLD_COPY_MODELS);

/** [column, referenced table, referenced key column] for every foreign key. */
const FOREIGN_KEYS: Partial<Record<Table, [string, Table, string][]>> = {
  project: [["playersNowEventId", "timelineEvent", "id"]],
  character: [["entityId", "entity", "id"]],
  location: [
    ["entityId", "entity", "id"],
    ["mapId", "map", "id"],
  ],
  organization: [
    ["entityId", "entity", "id"],
    ["parentOrgId", "organization", "entityId"],
  ],
  item: [
    ["entityId", "entity", "id"],
    ["itemTypeId", "itemType", "id"],
  ],
  relationship: [
    ["sourceEntityId", "entity", "id"],
    ["targetEntityId", "entity", "id"],
    ["startEventId", "timelineEvent", "id"],
    ["endEventId", "timelineEvent", "id"],
  ],
  entityTag: [
    ["entityId", "entity", "id"],
    ["tagId", "tag", "id"],
  ],
  // Image rows are not part of any record's snapshot; undo needs the file to
  // still exist, which the image sweep guarantees while a ledger entry
  // mentions it.
  entityImage: [
    ["entityId", "entity", "id"],
    ["imageId", "image", "id"],
  ],
  // Map images, like gallery images, are not part of any snapshot (see
  // entityImage).
  map: [
    ["imageId", "image", "id"],
    ["locationId", "entity", "id"],
  ],
  mapLayer: [["mapId", "map", "id"]],
  mapRegion: [
    ["mapId", "map", "id"],
    ["layerId", "mapLayer", "id"],
    ["entityId", "entity", "id"],
  ],
  mapRegionShape: [
    ["mapId", "map", "id"],
    ["regionId", "mapRegion", "id"],
    ["startEventId", "timelineEvent", "id"],
  ],
  mapPlacement: [
    ["mapId", "map", "id"],
    ["entityId", "entity", "id"],
    ["layerId", "mapLayer", "id"],
  ],
  // These name the ends for labels and check the places exist. The pins the
  // ends refer to (map_placements) are checked by the database; see
  // insertRows.
  mapRoute: [
    ["mapId", "map", "id"],
    ["fromEntityId", "entity", "id"],
    ["toEntityId", "entity", "id"],
    ["eventId", "timelineEvent", "id"],
    ["layerId", "mapLayer", "id"],
  ],
  timelineEvent: [
    ["eraId", "era", "id"],
    ["locationId", "entity", "id"],
    ["travelledFromId", "entity", "id"],
  ],
  timelineEventEntity: [
    ["timelineEventId", "timelineEvent", "id"],
    ["entityId", "entity", "id"],
  ],
  entityName: [
    ["entityId", "entity", "id"],
    ["startEventId", "timelineEvent", "id"],
    ["endEventId", "timelineEvent", "id"],
  ],
  entityStatus: [
    ["entityId", "entity", "id"],
    ["eventId", "timelineEvent", "id"],
  ],
  entityFormerSlug: [["entityId", "entity", "id"]],
  loreArticle: [
    ["parentArticleId", "loreArticle", "id"],
    ["categoryId", "loreCategory", "id"],
    ["timelineEventId", "timelineEvent", "id"],
    ["eraId", "era", "id"],
  ],
  loreArticleEntity: [
    ["loreArticleId", "loreArticle", "id"],
    ["entityId", "entity", "id"],
  ],
  loreArticleTag: [
    ["loreArticleId", "loreArticle", "id"],
    ["tagId", "tag", "id"],
  ],
  textSection: [
    ["entityId", "entity", "id"],
    ["loreArticleId", "loreArticle", "id"],
    ["timelineEventId", "timelineEvent", "id"],
  ],
  plotline: [["parentPlotlineId", "plotline", "id"]],
  plotPoint: [
    ["plotlineId", "plotline", "id"],
    ["sceneId", "scene", "id"],
    ["timelineEventId", "timelineEvent", "id"],
    ["locationId", "entity", "id"],
  ],
  plotPointEntity: [
    ["plotPointId", "plotPoint", "id"],
    ["entityId", "entity", "id"],
  ],
  chapter: [["workId", "work", "id"]],
  scene: [
    ["chapterId", "chapter", "id"],
    ["plotlineId", "plotline", "id"],
    ["locationId", "entity", "id"],
    ["timelineEventId", "timelineEvent", "id"],
  ],
  sceneCharacter: [
    ["sceneId", "scene", "id"],
    ["entityId", "entity", "id"],
  ],
  sceneSetting: [
    ["sceneId", "scene", "id"],
    ["entityId", "entity", "id"],
  ],
  sceneArc: [
    ["sceneId", "scene", "id"],
    ["plotlineId", "plotline", "id"],
  ],
  conversationLine: [
    ["conversationId", "conversation", "id"],
    ["speakerId", "entity", "id"],
    ["parentId", "conversationLine", "id"],
    ["goesToId", "conversationLine", "id"],
  ],
  quest: [
    ["giverId", "entity", "id"],
    ["locationId", "entity", "id"],
    ["chapterId", "chapter", "id"],
  ],
  questNode: [
    ["questId", "quest", "id"],
    ["locationId", "entity", "id"],
    ["timelineEventId", "timelineEvent", "id"],
    ["conversationId", "conversation", "id"],
  ],
  questNodeCharacter: [
    ["nodeId", "questNode", "id"],
    ["entityId", "entity", "id"],
  ],
  // endingLineId has no foreign key, so a path whose ending is gone doesn't
  // block an undo (see QuestPath in schema.prisma).
  questPath: [
    ["questId", "quest", "id"],
    ["fromNodeId", "questNode", "id"],
    ["toNodeId", "questNode", "id"],
  ],
  // Grants whose member or section is gone are left out of a restore first;
  // see restorableGrants.
  knowledgeGrant: [
    ["entityId", "entity", "id"],
    ["loreArticleId", "loreArticle", "id"],
    ["timelineEventId", "timelineEvent", "id"],
    ["eraId", "era", "id"],
    ["relationshipId", "relationship", "id"],
    ["entityNameId", "entityName", "id"],
    ["entityStatusId", "entityStatus", "id"],
    ["questId", "quest", "id"],
    ["characterId", "entity", "id"],
    ["fromEventId", "timelineEvent", "id"],
  ],
};

// Nullable Json columns must be written as DbNull, not null.
const NULLABLE_JSON: Partial<Record<Table, string[]>> = {
  relationship: ["metadata"],
  loreArticle: ["infobox"],
  project: ["timelineCalendar"],
};

const NOUN: Record<Table, [string, string]> = {
  project: ["project", "projects"],
  styleGuide: ["style guide", "style guides"],
  entityFieldSchema: ["field schema", "field schemas"],
  builtInTypeAppearance: ["entity type color", "entity type colors"],
  tag: ["tag", "tags"],
  itemType: ["entity type", "entity types"],
  map: ["map", "maps"],
  mapLayer: ["map layer", "map layers"],
  mapRegion: ["map region", "map regions"],
  mapRegionShape: ["map region shape", "map region shapes"],
  mapPlacement: ["map pin", "map pins"],
  mapRoute: ["map route", "map routes"],
  era: ["era", "eras"],
  entity: ["entity", "entities"],
  character: ["character", "characters"],
  location: ["location", "locations"],
  organization: ["organization", "organizations"],
  item: ["item", "items"],
  image: ["uploaded image", "uploaded images"],
  entityImage: ["gallery image", "gallery images"],
  relationship: ["relationship", "relationships"],
  entityTag: ["tag link", "tag links"],
  timelineEvent: ["timeline event", "timeline events"],
  timelineEventEntity: ["timeline event link", "timeline event links"],
  entityName: ["other name", "other names"],
  entityStatus: ["status change", "status changes"],
  entityFormerSlug: ["former address", "former addresses"],
  loreCategory: ["lore category", "lore categories"],
  loreArticle: ["lore article", "lore articles"],
  loreArticleEntity: ["lore article link", "lore article links"],
  loreArticleTag: ["lore tag link", "lore tag links"],
  textSection: ["secret section", "secret sections"],
  plotline: ["plotline", "plotlines"],
  plotStructure: ["plot structure", "plot structures"],
  work: ["work", "works"],
  chapter: ["chapter", "chapters"],
  scene: ["scene", "scenes"],
  sceneCharacter: ["scene appearance", "scene appearances"],
  sceneSetting: ["scene location", "scene locations"],
  sceneArc: ["scene plotline", "scene plotlines"],
  plotPoint: ["plot point", "plot points"],
  plotPointEntity: ["plot point link", "plot point links"],
  conversation: ["conversation", "conversations"],
  conversationLine: ["conversation line", "conversation lines"],
  quest: ["quest", "quests"],
  questNode: ["quest card", "quest cards"],
  questNodeCharacter: ["quest card appearance", "quest card appearances"],
  questPath: ["quest path", "quest paths"],
  knowledgeGrant: ["reveal", "reveals"],
};

const MAIN_TABLE: Record<LedgerModel, Table> = {
  Entity: "entity",
  Relationship: "relationship",
  LoreArticle: "loreArticle",
  LoreCategory: "loreCategory",
  TimelineEvent: "timelineEvent",
  Era: "era",
  Plotline: "plotline",
  PlotPoint: "plotPoint",
  PlotStructure: "plotStructure",
  Work: "work",
  Chapter: "chapter",
  Scene: "scene",
  ItemType: "itemType",
  Tag: "tag",
  StyleGuide: "styleGuide",
  EntityFieldSchema: "entityFieldSchema",
  BuiltInTypeAppearance: "builtInTypeAppearance",
  Map: "map",
  Quest: "quest",
  Conversation: "conversation",
  Project: "project",
  WorkOutline: "work",
  PlotlineOutline: "plotline",
  LoreCategoryOrder: "project",
};

/**
 * An organization's memberships that the members migration created, which
 * carry its `orgm_` id prefix. History recorded before memberships were
 * relationships stores an organization's member edits as this set (the
 * history migration rewrote them), so undoing such an entry replaces these
 * memberships with the recorded ones, as the entry's undo did before the
 * upgrade. Memberships created since are left alone. Entries recorded since
 * never capture an organization's relationships, so they never hold this set.
 */
export function legacyMembershipSet(
  organizationId: string,
): Prisma.RelationshipWhereInput {
  return {
    targetEntityId: organizationId,
    kind: "membership",
    id: { startsWith: "orgm_" },
  };
}

/**
 * The grants about a record: about the record itself, and about its other
 * names, status changes, and secret sections. They belong to the record's
 * history, so one undo chain covers what it says and who knows it.
 */
export function grantsAbout(
  model: LedgerModel,
  targetId: string,
): Prisma.KnowledgeGrantWhereInput | null {
  switch (model) {
    case "Entity":
      return {
        OR: [
          { entityId: targetId },
          { entityName: { entityId: targetId } },
          { entityStatus: { entityId: targetId } },
          { section: { entityId: targetId } },
        ],
      };
    case "LoreArticle":
      return {
        OR: [
          { loreArticleId: targetId },
          { section: { loreArticleId: targetId } },
        ],
      };
    case "TimelineEvent":
      return {
        OR: [
          { timelineEventId: targetId },
          { section: { timelineEventId: targetId } },
        ],
      };
    case "Era":
      return { eraId: targetId };
    case "Relationship":
      return { relationshipId: targetId };
    case "Quest":
      return { questId: targetId };
    default:
      return null;
  }
}

/** The rows a record owns: an UPDATE reversal replaces the whole set. */
function ownedSets(
  model: LedgerModel,
  targetId: string,
): Partial<Record<Table, Row>> {
  const grants = grantsAbout(model, targetId);
  return {
    ...linkSets(model, targetId),
    ...(grants && { knowledgeGrant: grants as Row }),
  };
}

function linkSets(
  model: LedgerModel,
  targetId: string,
): Partial<Record<Table, Row>> {
  switch (model) {
    case "Entity":
      return {
        entityTag: { entityId: targetId },
        entityImage: { entityId: targetId },
        entityName: { entityId: targetId },
        entityStatus: { entityId: targetId },
        textSection: { entityId: targetId },
        // History recorded before memberships were relationships stores an
        // organization's members as this set; see legacyMembershipSet.
        relationship: legacyMembershipSet(targetId),
      };
    case "LoreArticle":
      return {
        loreArticleEntity: { loreArticleId: targetId },
        loreArticleTag: { loreArticleId: targetId },
        textSection: { loreArticleId: targetId },
      };
    case "TimelineEvent":
      return {
        timelineEventEntity: { timelineEventId: targetId },
        textSection: { timelineEventId: targetId },
      };
    case "PlotPoint":
      return { plotPointEntity: { plotPointId: targetId } };
    case "Scene":
      return {
        sceneCharacter: { sceneId: targetId },
        sceneSetting: { sceneId: targetId },
        sceneArc: { sceneId: targetId },
      };
    case "Map":
      return {
        mapLayer: { mapId: targetId },
        mapRegion: { mapId: targetId },
        mapRegionShape: { mapId: targetId },
        mapPlacement: { mapId: targetId },
        mapRoute: { mapId: targetId },
      };
    case "Quest":
      return {
        questNode: { questId: targetId },
        questNodeCharacter: { node: { questId: targetId } },
        questPath: { questId: targetId },
      };
    case "Conversation":
      return { conversationLine: { conversationId: targetId } };
    default:
      return {};
  }
}

/** Only project creation and deletion cannot be reversed from the ledger. */
export function isReversible(
  model: LedgerModel,
  operation: "CREATE" | "UPDATE" | "DELETE",
): boolean {
  return model !== "Project" || operation === "UPDATE";
}

// ── Database access by table name ─────────────────────────────────────────

interface Delegate {
  findMany(args: object): Promise<Row[]>;
  createMany(args: object): Promise<{ count: number }>;
  updateMany(args: object): Promise<{ count: number }>;
  deleteMany(args: object): Promise<{ count: number }>;
}

function db(tx: Tx, table: Table): Delegate {
  return (tx as unknown as Record<Table, Delegate>)[table];
}

/** Dates become ISO strings, matching what comes back out of the Json column. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

async function rowsWhere(tx: Tx, table: Table, where: object): Promise<Row[]> {
  // Snapshots hold whole rows, including the world copy that PrismaService
  // omits from query results.
  const omit = WORLD_COPY_TABLES.has(table)
    ? { omit: { projectId: false } }
    : {};
  return plain(await db(tx, table).findMany({ where, ...omit }));
}

/** The key column of a table with a single-column key. */
function singleKey(table: Table): string {
  return TABLE_KEY[table][0]!;
}

function mainRowOf(snapshot: RecordSnapshot): Row {
  const row = snapshot.rows[MAIN_TABLE[snapshot.model]]?.[0];
  if (!row) throw new Error(`Snapshot of ${snapshot.model} has no main row`);
  return row;
}

/** The record's own row, without its extension or links. */
export function recordRowOf(
  snapshot: RecordSnapshot,
): Readonly<Record<string, unknown>> {
  return mainRowOf(snapshot);
}

/** "lore article": what messages call this kind of record. */
export function recordNoun(model: LedgerModel): string {
  return NOUN[MAIN_TABLE[model]][0];
}

/** Writes fields of the record's own row. The caller holds its lock. */
export async function updateRecordRow(
  tx: Tx,
  model: LedgerModel,
  targetId: string,
  data: Record<string, unknown>,
): Promise<void> {
  const table = MAIN_TABLE[model];
  await db(tx, table).updateMany({
    where: { [singleKey(table)]: targetId },
    data,
  });
}

/** Which of these records of one kind still exist. */
export async function existingRecords(
  tx: Tx,
  model: LedgerModel,
  targetIds: string[],
): Promise<Set<string>> {
  const table = MAIN_TABLE[model];
  const key = singleKey(table);
  const rows = await db(tx, table).findMany({
    where: { [key]: { in: targetIds } },
    select: { [key]: true },
  });
  return new Set(rows.map((row) => String(row[key])));
}

function keyWhere(table: Table, row: Row): Row {
  return Object.fromEntries(TABLE_KEY[table].map((k) => [k, row[k]]));
}

function writable(table: Table, row: Row): Row {
  const data: Row = { ...row };
  // History entries recorded before 0.9.0 hold the since-dropped graphLayout.
  if (table === "project") delete data.graphLayout;
  for (const field of NULLABLE_JSON[table] ?? []) {
    if (data[field] === null) data[field] = Prisma.DbNull;
  }
  return data;
}

async function pointersTo(
  tx: Tx,
  table: Table,
  field: string,
  targetId: string,
): Promise<PointerRestore[]> {
  const keyField = singleKey(table);
  const rows = await db(tx, table).findMany({
    where: { [field]: targetId },
    select: { [keyField]: true },
  });
  if (!rows.length) return [];
  return [
    {
      table,
      keys: rows.map((r) => String(r[keyField])),
      field,
      value: targetId,
      expect: null,
    },
  ];
}

/**
 * The journeys that arrive at a location, as the pointers their
 * travelled-from places are: a location's delete ends them (see
 * EntitiesService.delete), since a journey needs a destination. Each goes
 * back only on an event whose location is put back too.
 */
async function journeysArrivingAt(
  tx: Tx,
  locationId: string,
): Promise<PointerRestore[]> {
  const events = await tx.timelineEvent.findMany({
    where: { locationId, travelledFromId: { not: null } },
    orderBy: { id: "asc" },
    select: { id: true, travelledFromId: true },
  });
  const byOrigin = new Map<string, string[]>();
  for (const event of events) {
    const origin = event.travelledFromId!;
    byOrigin.set(origin, [...(byOrigin.get(origin) ?? []), event.id]);
  }
  return [...byOrigin].map(([origin, keys]) => ({
    table: "timelineEvent",
    keys,
    field: "travelledFromId",
    value: origin,
    expect: null,
    when: { locationId },
  }));
}

/** What the players' present holds once this event is deleted. */
function whenPlayersAreAt(event: Row): PointerRestore["when"] {
  const { dateWritten: written } = PLAYERS_NOW_LINK;
  const { [written]: text, ...when } = copiedDates(event, PLAYERS_NOW_LINK);
  // Releases older than written dates can't look for one.
  return { ...when, ...(text !== null && { [written]: text }) } as NonNullable<
    PointerRestore["when"]
  >;
}

/**
 * The world's players' present, when it is the event about to be deleted.
 * The delete copies the event's date in its place, so an undo links it to
 * the event again only while that date is still what the world holds.
 */
async function playersNowAt(
  tx: Tx,
  projectId: string,
  event: Row,
): Promise<PointerRestore[]> {
  const eventId = String(event.id);
  const world = await tx.project.count({
    where: { id: projectId, playersNowEventId: eventId },
  });
  if (!world) return [];
  return [
    {
      table: "project",
      keys: [projectId],
      field: "playersNowEventId",
      value: eventId,
      expect: null,
      when: whenPlayersAreAt(event),
    },
  ];
}

// ── Capture, one function per model ───────────────────────────────────────

type Captured = Omit<RecordSnapshot, "labels" | "model" | "targetId">;
type Dependents = Pick<Captured, "cascade" | "pointers">;

const EXTENSION_TABLE: Record<string, Table> = {
  CHARACTER: "character",
  LOCATION: "location",
  ORGANIZATION: "organization",
  ITEM: "item",
};

/** The record's own rows, and the grants about it. */
async function captureOwnRows(
  tx: Tx,
  ref: RecordRef,
): Promise<TableRows | null> {
  const rows = await captureRecordRows(tx, ref);
  const grants = rows && grantsAbout(ref.model, ref.targetId);
  if (!grants) return rows;
  return {
    ...rows,
    knowledgeGrant: await rowsWhere(tx, "knowledgeGrant", grants),
  };
}

/** The main row, 1:1 extension and the links a record owns. */
async function captureRecordRows(
  tx: Tx,
  ref: RecordRef,
): Promise<TableRows | null> {
  const id = ref.targetId;
  const single = async (
    table: Table,
    where: Row,
    owned?: () => Promise<TableRows>,
  ): Promise<TableRows | null> => {
    const [row] = await rowsWhere(tx, table, where);
    if (!row) return null;
    return { [table]: [row], ...(owned ? await owned() : {}) };
  };

  switch (ref.model) {
    case "Entity": {
      const [entity] = await rowsWhere(tx, "entity", { id });
      if (!entity) return null;
      const rows: TableRows = {
        entity: [entity],
        entityTag: await rowsWhere(tx, "entityTag", { entityId: id }),
        entityImage: await rowsWhere(tx, "entityImage", { entityId: id }),
        entityName: await rowsWhere(tx, "entityName", { entityId: id }),
        entityStatus: await rowsWhere(tx, "entityStatus", { entityId: id }),
        textSection: await rowsWhere(tx, "textSection", { entityId: id }),
      };
      const extension = EXTENSION_TABLE[String(entity.type)];
      if (extension) {
        rows[extension] = await rowsWhere(tx, extension, { entityId: id });
      }
      return rows;
    }
    case "Relationship":
      return single("relationship", { id });
    case "LoreArticle":
      return single("loreArticle", { id }, async () => ({
        loreArticleEntity: await rowsWhere(tx, "loreArticleEntity", {
          loreArticleId: id,
        }),
        loreArticleTag: await rowsWhere(tx, "loreArticleTag", {
          loreArticleId: id,
        }),
        textSection: await rowsWhere(tx, "textSection", { loreArticleId: id }),
      }));
    case "LoreCategory":
      return single("loreCategory", { id });
    case "TimelineEvent":
      return single("timelineEvent", { id }, async () => ({
        timelineEventEntity: await rowsWhere(tx, "timelineEventEntity", {
          timelineEventId: id,
        }),
        textSection: await rowsWhere(tx, "textSection", {
          timelineEventId: id,
        }),
      }));
    case "Era":
      return single("era", { id });
    case "Plotline":
      return single("plotline", { id });
    case "PlotPoint":
      return single("plotPoint", { id }, async () => ({
        plotPointEntity: await rowsWhere(tx, "plotPointEntity", {
          plotPointId: id,
        }),
      }));
    case "PlotStructure":
      return single("plotStructure", { id });
    case "Work":
      return single("work", { id });
    case "Chapter":
      return single("chapter", { id });
    case "Scene":
      return single("scene", { id }, async () => ({
        sceneCharacter: await rowsWhere(tx, "sceneCharacter", { sceneId: id }),
        sceneSetting: await rowsWhere(tx, "sceneSetting", { sceneId: id }),
        sceneArc: await rowsWhere(tx, "sceneArc", { sceneId: id }),
      }));
    case "ItemType":
      return single("itemType", { id });
    case "Tag":
      return single("tag", { id });
    case "Map":
      return single("map", { id }, async () => ({
        mapLayer: await rowsWhere(tx, "mapLayer", { mapId: id }),
        mapRegion: await rowsWhere(tx, "mapRegion", { mapId: id }),
        mapRegionShape: await rowsWhere(tx, "mapRegionShape", { mapId: id }),
        mapPlacement: await rowsWhere(tx, "mapPlacement", { mapId: id }),
        mapRoute: await rowsWhere(tx, "mapRoute", { mapId: id }),
      }));
    case "Quest":
      return single("quest", { id }, async () => ({
        questNode: await rowsWhere(tx, "questNode", { questId: id }),
        questNodeCharacter: await rowsWhere(tx, "questNodeCharacter", {
          node: { questId: id },
        }),
        questPath: await rowsWhere(tx, "questPath", { questId: id }),
      }));
    case "Conversation":
      return single("conversation", { id }, async () => ({
        conversationLine: await rowsWhere(tx, "conversationLine", {
          conversationId: id,
        }),
      }));
    case "StyleGuide":
      return single("styleGuide", { projectId: id });
    case "EntityFieldSchema":
      return single("entityFieldSchema", {
        projectId: ref.projectId,
        entityType: id,
      });
    case "BuiltInTypeAppearance":
      return single("builtInTypeAppearance", {
        projectId: ref.projectId,
        entityType: id,
      });
    case "Project": {
      const rows = await single("project", { id });
      // The plain settings are unlogged; restoring an old project row must
      // not move the user's settings back.
      const row = rows?.project?.[0];
      if (row) {
        for (const key of PLAIN_PROJECT_SETTINGS) delete row[key];
      }
      return rows;
    }
    case "WorkOutline":
    case "PlotlineOutline":
    case "LoreCategoryOrder":
      return outlineRows(tx, ref);
  }
}

/**
 * The ordering columns of a parent's children, in order. Null when the parent
 * is gone.
 */
async function outlineRows(tx: Tx, ref: RecordRef): Promise<TableRows | null> {
  if (ref.model === "LoreCategoryOrder") {
    const project = await tx.project.findUnique({
      where: { id: ref.targetId },
      select: { id: true },
    });
    if (!project) return null;
    const loreCategory = await tx.loreCategory.findMany({
      where: { projectId: project.id },
      select: { id: true, sortOrder: true },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    });
    return { loreCategory };
  }
  if (ref.model === "WorkOutline") {
    const work = await tx.work.findFirst({
      where: { id: ref.targetId, projectId: ref.projectId },
      select: { id: true },
    });
    if (!work) return null;
    const chapter = await tx.chapter.findMany({
      where: { workId: work.id },
      select: { id: true, sequenceNumber: true },
      orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }],
    });
    const scene = await tx.scene.findMany({
      where: { chapter: { workId: work.id } },
      select: { id: true, chapterId: true, sequenceNumber: true },
      orderBy: [{ chapterId: "asc" }, { sequenceNumber: "asc" }, { id: "asc" }],
    });
    return { chapter, scene };
  }
  const plotline = await tx.plotline.findFirst({
    where: { id: ref.targetId, projectId: ref.projectId },
    select: { id: true },
  });
  if (!plotline) return null;
  const plotPoint = await tx.plotPoint.findMany({
    where: { plotlineId: plotline.id },
    select: { id: true, sequenceNumber: true },
    orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }],
  });
  return { plotPoint };
}

/** Names for an outline's view: the parent's and every child's. */
async function outlineLabels(
  tx: Tx,
  ref: RecordRef,
  rows: TableRows,
): Promise<Record<string, string>> {
  const labels: Record<string, string> = {};
  const ids = (table: Table) => (rows[table] ?? []).map((r) => String(r.id));
  if (ref.model === "LoreCategoryOrder") {
    for (const c of await tx.loreCategory.findMany({
      where: { id: { in: ids("loreCategory") } },
      select: { id: true, name: true },
    })) {
      labels[c.id] = c.name;
    }
    return labels;
  }
  if (ref.model === "WorkOutline") {
    const work = await tx.work.findUnique({
      where: { id: ref.targetId },
      select: { title: true },
    });
    if (work) labels[ref.targetId] = work.title;
    for (const c of await tx.chapter.findMany({
      where: { id: { in: ids("chapter") } },
      select: { id: true, title: true },
    })) {
      labels[c.id] = c.title;
    }
    for (const sc of await tx.scene.findMany({
      where: { id: { in: ids("scene") } },
      select: { id: true, title: true },
    })) {
      labels[sc.id] = sc.title ?? "Untitled scene";
    }
    return labels;
  }
  const plotline = await tx.plotline.findUnique({
    where: { id: ref.targetId },
    select: { name: true },
  });
  if (plotline) labels[ref.targetId] = plotline.name;
  for (const pp of await tx.plotPoint.findMany({
    where: { id: { in: ids("plotPoint") } },
    select: { id: true, title: true },
  })) {
    labels[pp.id] = pp.title;
  }
  return labels;
}

async function scenesCascade(tx: Tx, sceneIds: string[]): Promise<Dependents> {
  const pointers: PointerRestore[] = [];
  for (const sceneId of sceneIds) {
    pointers.push(...(await pointersTo(tx, "plotPoint", "sceneId", sceneId)));
  }
  return {
    cascade: {
      sceneCharacter: sceneIds.length
        ? await rowsWhere(tx, "sceneCharacter", { sceneId: { in: sceneIds } })
        : [],
      sceneSetting: sceneIds.length
        ? await rowsWhere(tx, "sceneSetting", { sceneId: { in: sceneIds } })
        : [],
      sceneArc: sceneIds.length
        ? await rowsWhere(tx, "sceneArc", { sceneId: { in: sceneIds } })
        : [],
    },
    pointers,
  };
}

/** The quests that belong to chapters, whose delete clears their part. */
async function questsInChapters(
  tx: Tx,
  chapterIds: string[],
): Promise<PointerRestore[]> {
  const pointers: PointerRestore[] = [];
  for (const chapterId of chapterIds) {
    pointers.push(...(await pointersTo(tx, "quest", "chapterId", chapterId)));
  }
  return pointers;
}

/**
 * What deleting the record would take with it: other records' rows removed
 * by cascade, and pointers set to null. Only deletes and the undo of a
 * creation need this.
 */
async function captureDependents(
  tx: Tx,
  ref: RecordRef,
  own: TableRows,
): Promise<Dependents> {
  const id = ref.targetId;
  switch (ref.model) {
    case "Entity": {
      const type = own.entity?.[0]?.type;
      const cascade: TableRows = {
        relationship: await rowsWhere(tx, "relationship", {
          OR: [{ sourceEntityId: id }, { targetEntityId: id }],
        }),
        timelineEventEntity: await rowsWhere(tx, "timelineEventEntity", {
          entityId: id,
        }),
        loreArticleEntity: await rowsWhere(tx, "loreArticleEntity", {
          entityId: id,
        }),
        plotPointEntity: await rowsWhere(tx, "plotPointEntity", {
          entityId: id,
        }),
        sceneCharacter: await rowsWhere(tx, "sceneCharacter", { entityId: id }),
        sceneSetting: await rowsWhere(tx, "sceneSetting", { entityId: id }),
        mapPlacement: await rowsWhere(tx, "mapPlacement", { entityId: id }),
        // Routes end at pins, so a location's pins take its routes with them.
        mapRoute: await rowsWhere(tx, "mapRoute", {
          OR: [{ fromEntityId: id }, { toEntityId: id }],
        }),
        // The entity's old addresses go with it, and an undone delete
        // brings them back (see restorableFormerSlugs).
        entityFormerSlug: await rowsWhere(tx, "entityFormerSlug", {
          entityId: id,
        }),
        questNodeCharacter: await rowsWhere(tx, "questNodeCharacter", {
          entityId: id,
        }),
        // What the character knows, and who knows the relationships that go
        // with the entity. Grants about the entity are its own rows; they are
        // left out by id, because a NOT over nullable columns matches no row
        // where one of them is null.
        knowledgeGrant: await rowsWhere(tx, "knowledgeGrant", {
          OR: [
            { characterId: id },
            {
              relationship: {
                OR: [{ sourceEntityId: id }, { targetEntityId: id }],
              },
            },
          ],
          id: {
            notIn: (own.knowledgeGrant ?? []).map((row) => String(row.id)),
          },
        }),
      };
      return {
        cascade,
        pointers: [
          ...(await pointersTo(tx, "scene", "locationId", id)),
          ...(await pointersTo(tx, "plotPoint", "locationId", id)),
          ...(await pointersTo(tx, "timelineEvent", "locationId", id)),
          ...(await pointersTo(tx, "timelineEvent", "travelledFromId", id)),
          // After the locationId pointers, so they are put back first.
          ...(await journeysArrivingAt(tx, id)),
          ...(await pointersTo(tx, "map", "locationId", id)),
          ...(await pointersTo(tx, "mapRegion", "entityId", id)),
          ...(await pointersTo(tx, "quest", "giverId", id)),
          ...(await pointersTo(tx, "quest", "locationId", id)),
          ...(await pointersTo(tx, "questNode", "locationId", id)),
          ...(await pointersTo(tx, "conversationLine", "speakerId", id)),
          ...(type === "ORGANIZATION"
            ? await pointersTo(tx, "organization", "parentOrgId", id)
            : []),
        ],
      };
    }
    case "LoreArticle":
      return {
        cascade: {},
        pointers: await pointersTo(tx, "loreArticle", "parentArticleId", id),
      };
    case "LoreCategory":
      return {
        cascade: {},
        pointers: await pointersTo(tx, "loreArticle", "categoryId", id),
      };
    case "TimelineEvent":
      return {
        // A journey's routes go with its event.
        cascade: { mapRoute: await rowsWhere(tx, "mapRoute", { eventId: id }) },
        pointers: [
          ...(await pointersTo(tx, "scene", "timelineEventId", id)),
          ...(await pointersTo(tx, "plotPoint", "timelineEventId", id)),
          ...(await pointersTo(tx, "loreArticle", "timelineEventId", id)),
          ...(await pointersTo(tx, "entityName", "startEventId", id)),
          ...(await pointersTo(tx, "entityName", "endEventId", id)),
          ...(await pointersTo(tx, "entityStatus", "eventId", id)),
          ...(await pointersTo(tx, "relationship", "startEventId", id)),
          ...(await pointersTo(tx, "relationship", "endEventId", id)),
          ...(await pointersTo(tx, "questNode", "timelineEventId", id)),
          ...(await pointersTo(tx, "knowledgeGrant", "fromEventId", id)),
          ...(await pointersTo(tx, "mapRegionShape", "startEventId", id)),
          ...(await playersNowAt(tx, ref.projectId, own.timelineEvent![0]!)),
        ],
      };
    case "Era":
      return {
        cascade: {},
        pointers: [
          ...(await pointersTo(tx, "timelineEvent", "eraId", id)),
          ...(await pointersTo(tx, "loreArticle", "eraId", id)),
        ],
      };
    case "Plotline": {
      const plotPoints = await rowsWhere(tx, "plotPoint", { plotlineId: id });
      return {
        cascade: {
          plotPoint: plotPoints,
          plotPointEntity: plotPoints.length
            ? await rowsWhere(tx, "plotPointEntity", {
                plotPointId: { in: plotPoints.map((p) => p.id) },
              })
            : [],
          sceneArc: await rowsWhere(tx, "sceneArc", { plotlineId: id }),
        },
        pointers: [
          ...(await pointersTo(tx, "plotline", "parentPlotlineId", id)),
          ...(await pointersTo(tx, "scene", "plotlineId", id)),
        ],
      };
    }
    case "Work": {
      const chapters = await rowsWhere(tx, "chapter", { workId: id });
      const scenes = chapters.length
        ? await rowsWhere(tx, "scene", {
            chapterId: { in: chapters.map((c) => c.id) },
          })
        : [];
      const parts = await scenesCascade(
        tx,
        scenes.map((s) => String(s.id)),
      );
      return {
        cascade: { chapter: chapters, scene: scenes, ...parts.cascade },
        pointers: [
          ...parts.pointers,
          ...(await questsInChapters(
            tx,
            chapters.map((c) => String(c.id)),
          )),
        ],
      };
    }
    case "Chapter": {
      const scenes = await rowsWhere(tx, "scene", { chapterId: id });
      const parts = await scenesCascade(
        tx,
        scenes.map((s) => String(s.id)),
      );
      return {
        cascade: { scene: scenes, ...parts.cascade },
        pointers: [...parts.pointers, ...(await questsInChapters(tx, [id]))],
      };
    }
    case "Scene":
      return {
        cascade: {},
        pointers: await pointersTo(tx, "plotPoint", "sceneId", id),
      };
    case "ItemType":
      return {
        cascade: {},
        pointers: await pointersTo(tx, "item", "itemTypeId", id),
      };
    case "Tag":
      return {
        cascade: {
          entityTag: await rowsWhere(tx, "entityTag", { tagId: id }),
          loreArticleTag: await rowsWhere(tx, "loreArticleTag", { tagId: id }),
        },
        pointers: [],
      };
    case "Conversation":
      return {
        cascade: {},
        pointers: await pointersTo(tx, "questNode", "conversationId", id),
      };
    default:
      return { cascade: {}, pointers: [] };
  }
}

/**
 * Serialises writes and undos on one record for the rest of the transaction.
 * Without it, an undo can pass its "changed since?" check while an edit is in
 * flight and then overwrite that edit once it commits.
 */
/**
 * Serialises renames within a project. A write that may rename a record, and
 * an undo of a rename, take it before locking any record, so two renames that
 * rewrite each other's references queue instead of deadlocking. The wait is
 * bounded by the connection's lock_timeout (see PrismaService).
 */
export async function lockRenames(tx: Tx, projectId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${renameLockKey(projectId)}))`;
}

/**
 * Takes the project's rename lock (see lockRenames) only if it is free right
 * now, without waiting. Resolves to whether it was taken.
 */
export async function tryLockRenames(
  tx: Tx,
  projectId: string,
): Promise<boolean> {
  const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
    SELECT pg_try_advisory_xact_lock(hashtext(${renameLockKey(projectId)})) AS locked`;
  return row?.locked === true;
}

function renameLockKey(projectId: string): string {
  return `rename:${projectId}`;
}

export async function lockRecord(tx: Tx, ref: RecordRef): Promise<void> {
  const key = `${ref.model}:${ref.projectId}:${ref.targetId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

// ── Labels ────────────────────────────────────────────────────────────────

const NAME_SOURCE: Partial<Record<Table, [Table, string]>> = {
  entity: ["entity", "name"],
  character: ["entity", "name"],
  organization: ["entity", "name"],
  tag: ["tag", "name"],
  itemType: ["itemType", "name"],
  map: ["map", "name"],
  mapLayer: ["mapLayer", "name"],
  era: ["era", "name"],
  timelineEvent: ["timelineEvent", "name"],
  loreArticle: ["loreArticle", "title"],
  loreCategory: ["loreCategory", "name"],
  plotline: ["plotline", "name"],
  work: ["work", "title"],
  chapter: ["chapter", "title"],
  scene: ["scene", "title"],
  plotPoint: ["plotPoint", "title"],
  conversation: ["conversation", "name"],
  quest: ["quest", "name"],
  questNode: ["questNode", "title"],
  entityName: ["entityName", "name"],
  entityStatus: ["entityStatus", "status"],
};

function eachTable(...groups: TableRows[]): Array<[Table, Row[]]> {
  const out: Array<[Table, Row[]]> = [];
  for (const group of groups) {
    for (const [table, rows] of Object.entries(group)) {
      if (rows?.length) out.push([table as Table, rows]);
    }
  }
  return out;
}

async function collectLabels(
  tx: Tx,
  captured: Captured,
): Promise<Record<string, string>> {
  const wanted = new Map<Table, Set<string>>();
  for (const [table, rows] of eachTable(captured.rows, captured.cascade)) {
    for (const [field, target] of FOREIGN_KEYS[table] ?? []) {
      const source = NAME_SOURCE[target]?.[0];
      if (!source) continue;
      for (const row of rows) {
        if (row[field] == null) continue;
        if (!wanted.has(source)) wanted.set(source, new Set());
        wanted.get(source)!.add(String(row[field]));
      }
    }
  }

  const labels: Record<string, string> = {};
  for (const [source, ids] of wanted) {
    const nameField = NAME_SOURCE[source]![1];
    const found = await db(tx, source).findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, [nameField]: true },
    });
    for (const row of found) {
      labels[String(row.id)] =
        (row[nameField] as string | null) ?? `Untitled ${NOUN[source][0]}`;
    }
  }
  const memberIds = eachTable(captured.rows, captured.cascade).flatMap(
    ([table, rows]) =>
      table === "knowledgeGrant"
        ? rows.flatMap((row) => (row.memberId ? [String(row.memberId)] : []))
        : [],
  );
  if (memberIds.length) {
    const members = await tx.worldMember.findMany({
      where: { id: { in: memberIds } },
      select: { id: true, user: { select: { name: true, username: true } } },
    });
    for (const { id, user } of members) {
      labels[id] = user.name?.trim() || user.username;
    }
  }
  return labels;
}

export async function captureRecord(
  tx: Tx,
  ref: RecordRef,
  options: { dependents: boolean },
): Promise<RecordSnapshot | null> {
  const rows = await captureOwnRows(tx, ref);
  if (!rows) return null;
  if (isOutlineModel(ref.model)) {
    return {
      model: ref.model,
      targetId: ref.targetId,
      rows,
      cascade: {},
      pointers: [],
      labels: await outlineLabels(tx, ref, rows),
    };
  }
  let captured: Captured = options.dependents
    ? { rows, ...(await captureDependents(tx, ref, rows)) }
    : { rows, cascade: {}, pointers: [] };
  const dateLabels: Record<string, string> = {};
  const texts = writtenDatesIn(captured.rows, captured.cascade);
  if (texts.size) {
    const calendar = await loadStatusCalendar(tx, ref.projectId);
    captured = {
      ...captured,
      rows: withCountingDates(captured.rows, calendar),
      cascade: withCountingDates(captured.cascade, calendar),
    };
    for (const text of texts) {
      dateLabels[text] = writtenDateLabel(text, calendar);
    }
  }
  return {
    model: ref.model,
    targetId: ref.targetId,
    ...captured,
    labels: { ...(await collectLabels(tx, captured)), ...dateLabels },
  };
}

/** Folds the rows another record's delete removes into a snapshot's cascade. */
export function absorbCascade(
  into: RecordSnapshot,
  other: RecordSnapshot,
): void {
  for (const [table, rows] of eachTable(other.rows, other.cascade)) {
    into.cascade[table] = [...(into.cascade[table] ?? []), ...rows];
  }
  into.pointers.push(...other.pointers);
  Object.assign(into.labels, other.labels);
}

// ── Display view ──────────────────────────────────────────────────────────

const VIEW_SKIP = new Set(["projectId", "createdAt", "updatedAt", "entityId"]);

function labelOf(snapshot: RecordSnapshot, id: unknown): string {
  return snapshot.labels[String(id)] ?? String(id);
}

function setView(
  snapshot: RecordSnapshot,
  table: Table,
  row: Row,
): [string, string] | null {
  const withRole = (name: string) =>
    row.role ? `${name} (${String(row.role)})` : name;
  switch (table) {
    case "entityTag":
    case "loreArticleTag":
      return ["tags", labelOf(snapshot, row.tagId)];
    case "entityImage":
      return ["images", galleryEntryView(row)];
    case "entityName":
      return ["names", nameEntryView(snapshot, row)];
    case "entityStatus":
      return ["statuses", statusEntryView(snapshot, row)];
    case "relationship":
      // Only a legacy membership set (see legacyMembershipSet) reaches here.
      return [
        "members",
        `${labelOf(snapshot, row.sourceEntityId)} (${String(row.label)})`,
      ];
    case "loreArticleEntity":
      return ["entities", labelOf(snapshot, row.entityId)];
    case "timelineEventEntity":
    case "plotPointEntity":
      return ["entities", withRole(labelOf(snapshot, row.entityId))];
    case "sceneSetting":
      return ["other locations", labelOf(snapshot, row.entityId)];
    case "sceneArc":
      return ["other plotlines", labelOf(snapshot, row.plotlineId)];
    case "mapLayer":
      return ["layers", layerEntryView(row)];
    case "mapRegion":
      return ["regions", regionEntryView(snapshot, row)];
    case "mapPlacement":
      return ["pins", pinEntryView(snapshot, row)];
    case "mapRoute":
      return ["routes", routeEntryView(snapshot, row)];
    case "knowledgeGrant":
      return ["knownBy", grantEntryView(snapshot, row)];
    case "sceneCharacter":
      return [
        "characters",
        row.isPov
          ? `${labelOf(snapshot, row.entityId)} (POV)`
          : withRole(labelOf(snapshot, row.entityId)),
      ];
    default:
      return null;
  }
}

/**
 * One gallery entry for the history view, e.g. `2. Clone Wars (profile)`,
 * or `1. Turnaround: Side view (crop 50%, 20%)` for an image positioned off
 * center. The position leads so the sorted list keeps gallery order and a
 * reorder shows as a change. Snapshots from before crops existed have no
 * crop columns and read as centered.
 */
function galleryEntryView(row: Row): string {
  if (row.position === undefined) return "";
  const name = row.label ? String(row.label) : "Untitled image";
  const caption = row.caption ? `: ${String(row.caption)}` : "";
  const cropX = row.cropX === undefined ? 50 : Number(row.cropX);
  const cropY = row.cropY === undefined ? 50 : Number(row.cropY);
  const crop =
    cropX === 50 && cropY === 50 ? "" : ` (crop ${cropX}%, ${cropY}%)`;
  const profile = row.isProfile ? " (profile)" : "";
  return `${Number(row.position) + 1}. ${name}${caption}${crop}${profile}`;
}

/**
 * One pin for the history view, e.g. `Coruscant at 41%, 63%`: the location
 * and where it is on the image, so a moved pin shows as a change.
 */
function pinEntryView(snapshot: RecordSnapshot, row: Row): string {
  if (row.x === undefined) return "";
  const percent = (value: unknown) => `${Math.round(Number(value) * 100)}%`;
  return `${labelOf(snapshot, row.entityId)} at ${percent(row.x)}, ${percent(row.y)}`;
}

/**
 * One route for the history view, e.g. `The Ember Road (Coruscant to
 * Tatooine)`. Its shape is reported separately (see routeShapes in viewOf),
 * so reshaping a route reads as a change of shape, not a new route.
 */
function routeEntryView(snapshot: RecordSnapshot, row: Row): string {
  if (row.fromEntityId === undefined) return "";
  const ends = `${labelOf(snapshot, row.fromEntityId)} to ${labelOf(snapshot, row.toEntityId)}`;
  const label = row.name ? `${String(row.name)} (${ends})` : ends;
  return row.eventId
    ? `${label}, journey ${labelOf(snapshot, row.eventId)}`
    : label;
}

/** One layer for the history view, e.g. `Smugglers' caves (secret)`. */
function layerEntryView(row: Row): string {
  const notes = [
    row.secret ? "secret" : null,
    row.shownAtFirst ? null : "hidden at first",
  ].filter(Boolean);
  return `${String(row.name)}${notes.length ? ` (${notes.join(", ")})` : ""}`;
}

/**
 * When a region takes on a shape, for the history view, e.g. `The Marches
 * from Battle of the Ford`, or `The Marches off the map from 1204-05-01`.
 */
function regionTimeView(snapshot: RecordSnapshot, shape: Row): string {
  const region = snapshot.rows.mapRegion?.find(
    (row) => row.id === shape.regionId,
  );
  const off = (shape.points as unknown[]).length === 0 ? " off the map" : "";
  const from = periodPhrase(snapshot, shape) ?? "without a date";
  return `${String(region?.name)}${off} ${from}`;
}

/** One region for the history view, e.g. `The Marches (House Vane)`. */
function regionEntryView(snapshot: RecordSnapshot, row: Row): string {
  return row.entityId
    ? `${String(row.name)} (${labelOf(snapshot, row.entityId)})`
    : String(row.name);
}

/**
 * One other name for the history view, e.g. `1. Darth Vader (secret, from
 * Fall of the Republic to 4 ABY)`. The position leads so the sorted list
 * keeps the author's order and a reorder shows as a change. An end that is an
 * event shows the event's name; its date columns then hold only a copy.
 */
function nameEntryView(snapshot: RecordSnapshot, row: Row): string {
  if (row.position === undefined) return "";
  const notes = [
    row.secret ? "secret" : null,
    periodPhrase(snapshot, row),
  ].filter(Boolean);
  const suffix = notes.length ? ` (${notes.join(", ")})` : "";
  return `${Number(row.position) + 1}. ${String(row.name)}${suffix}`;
}

/** The columns of a period's two ends, on other names and relationships. */
const PERIOD_COLUMNS = [
  "startEventId",
  "startDate",
  "startDateValue",
  "startDateWritten",
  "startDetachedEventId",
  "endEventId",
  "endDate",
  "endDateValue",
  "endDateWritten",
  "endDetachedEventId",
];

/**
 * A row's period for the history view, e.g. `from Fall of the Republic to 4
 * ABY`, `from X`, or `until X`; null when both ends are open. An end that is
 * an event shows the event's name; its date columns then hold only a copy.
 */
function periodPhrase(snapshot: RecordSnapshot, row: Row): string | null {
  const end = (side: "start" | "end") => {
    const event = row[`${side}EventId`];
    const written = row[`${side}DateWritten`];
    const date = row[`${side}Date`] ?? row[`${side}DateValue`];
    if (event != null) return labelOf(snapshot, event);
    if (written != null) return labelOf(snapshot, written);
    return date == null ? null : String(date);
  };
  const from = end("start");
  const to = end("end");
  if (from && to) return `from ${from} to ${to}`;
  if (from) return `from ${from}`;
  if (to) return `until ${to}`;
  return null;
}

/**
 * One grant for the history view, e.g. `to Kael from The Feast (overheard the
 * duke)`, or `of the name Darth Vader to Kael` for a part of the record. The
 * history says "Added reveal" before it.
 */
function grantEntryView(snapshot: RecordSnapshot, row: Row): string {
  if (row.audience === undefined) return "";
  const who =
    row.audience === "ALL_PLAYERS"
      ? "all players"
      : labelOf(snapshot, row.characterId ?? row.memberId);
  const what =
    row.entityNameId != null
      ? `of the name ${labelOf(snapshot, row.entityNameId)} `
      : row.entityStatusId != null
        ? `of the status ${labelOf(snapshot, row.entityStatusId)} `
        : row.sectionId != null
          ? "of a secret section "
          : "";
  const from =
    row.fromEventId != null
      ? labelOf(snapshot, row.fromEventId)
      : ((row.fromDateWritten != null
          ? labelOf(snapshot, row.fromDateWritten)
          : row.fromDate) ??
        row.fromDateValue ??
        (row.fromSet ? "a deleted event" : null));
  const since = from == null ? "" : ` from ${String(from)}`;
  const note = row.note ? ` (${excerptOf(String(row.note))})` : "";
  return `${what}to ${who}${since}${note}`;
}

/**
 * One status change for the history view, e.g. `Deceased at Battle of Endor
 * (secret)`. A change whose event was deleted shows the date it kept.
 */
function statusEntryView(snapshot: RecordSnapshot, row: Row): string {
  const at =
    row.eventId != null
      ? labelOf(snapshot, row.eventId)
      : row.date != null
        ? `${row.dateWritten != null ? labelOf(snapshot, row.dateWritten) : String(row.date)}, needs an event`
        : "no event";
  const secret = row.secret ? " (secret)" : "";
  return `${String(row.status)} at ${at}${secret}`;
}

/**
 * The views of a record before and after an update. A quest's or
 * conversation's views name only the cards, paths, and lines that differ,
 * because one entry is stored for each small change to what can be hundreds
 * of them.
 */
export function updateViews(
  before: RecordSnapshot | null,
  after: RecordSnapshot | null,
): [Row | null, Row | null] {
  if (!before || !after || !PART_TABLES[before.model]) {
    return [viewOf(before), viewOf(after)];
  }
  const parts = changedParts(before, after);
  return [viewOf(before, parts), viewOf(after, parts)];
}

/** The owned sets of the models whose rows have ids and texts of their own. */
const PART_TABLES: Partial<Record<LedgerModel, Table[]>> = {
  Quest: ["questNode", "questNodeCharacter", "questPath"],
  Conversation: ["conversationLine"],
};

/** The ids of the cards, paths, and lines that two snapshots don't share. */
function changedParts(
  before: RecordSnapshot,
  after: RecordSnapshot,
): Set<string> {
  const ids = new Set<string>();
  for (const table of PART_TABLES[before.model] ?? []) {
    const { changed, added } = rowDifference(
      table,
      before.rows[table] ?? [],
      after.rows[table] ?? [],
    );
    // A card also changes with the characters that appear on it.
    const key = table === "questNodeCharacter" ? "nodeId" : "id";
    for (const row of [...changed, ...added]) ids.add(String(row[key]));
  }
  return ids;
}

/** The earlier rows that were altered or removed, and the rows that are new. */
function rowDifference(
  table: Table,
  before: Row[],
  after: Row[],
): { changed: Row[]; added: Row[] } {
  const keyOf = (row: Row) => JSON.stringify(keyWhere(table, row));
  const content = (row: Row) => canonicalRows({ [table]: [row] });
  const now = new Map(after.map((row) => [keyOf(row), row]));
  const then = new Set(before.map(keyOf));
  return {
    changed: before.filter((row) => {
      const current = now.get(keyOf(row));
      return !current || content(current) !== content(row);
    }),
    added: after.filter((row) => !then.has(keyOf(row))),
  };
}

/**
 * A flat, human-readable view of a snapshot for the history UI: the record's
 * own fields, its extension fields, referenced records by name, and its owned
 * links as name lists. With `parts`, only the cards, paths, and lines with
 * those ids are listed.
 */
export function viewOf(
  snapshot: RecordSnapshot | null,
  parts?: ReadonlySet<string>,
): Row | null {
  if (!snapshot) return null;
  if (isOutlineModel(snapshot.model)) return outlineView(snapshot);
  const view: Row = {};
  const sets = ownedSets(snapshot.model, snapshot.targetId);
  const lists = new Map<string, string[]>();

  for (const table of INSERT_ORDER) {
    const rows = snapshot.rows[table];
    if (!rows) continue;

    if (table in sets) {
      for (const row of rows) {
        const entry = setView(snapshot, table, row);
        if (!entry) continue;
        lists.set(entry[0], [...(lists.get(entry[0]) ?? []), entry[1]]);
      }
      const key = setView(snapshot, table, {})?.[0];
      // Most records have no grants, so none are left out of the view.
      if (key && !lists.has(key) && table !== "knowledgeGrant") {
        lists.set(key, []);
      }
      continue;
    }

    // The main row and a 1:1 extension row contribute their fields directly;
    // a referenced record also appears by name next to its id.
    for (const [field, value] of Object.entries(rows[0] ?? {})) {
      if (VIEW_SKIP.has(field)) continue;
      if (field.endsWith("Id") && value != null) {
        const label = snapshot.labels[String(value)];
        if (label) view[field.slice(0, -2)] = label;
      }
      view[field] = value;
    }
  }

  const written = writtenDatesIn(ownRows(snapshot, sets));
  if (written.size) {
    view[DATE_LABELS] = Object.fromEntries(
      [...written].map((text) => [text, labelOf(snapshot, text)]),
    );
  }

  for (const [key, values] of lists) view[key] = [...values].sort();

  if (snapshot.model === "Map") Object.assign(view, mapView(snapshot));

  if (snapshot.rows.textSection?.length) {
    Object.assign(view, sectionsView(snapshot.rows.textSection));
  }
  if (snapshot.model === "PlotStructure") {
    Object.assign(view, beatsView(view.beats));
  }
  if (snapshot.model === "Quest") {
    Object.assign(view, flowchartView(snapshot, parts));
  }
  if (snapshot.model === "Conversation") {
    Object.assign(view, linesView(snapshot, parts));
  }

  // A relationship's period reads as one phrase, like an other name's, in
  // place of its bound columns and the names of its events.
  if (snapshot.model === "Relationship") {
    const row = snapshot.rows.relationship?.[0];
    if (row) view.period = periodPhrase(snapshot, row);
    for (const field of [
      ...PERIOD_COLUMNS,
      "startEvent",
      "endEvent",
      DATE_LABELS,
    ]) {
      delete view[field];
    }
  }
  return view;
}

/** A snapshot's rows without its owned sets. */
function ownRows(
  { rows }: RecordSnapshot,
  sets: ReturnType<typeof ownedSets>,
): TableRows {
  return Object.fromEntries(
    Object.entries(rows).filter(([table]) => !(table in sets)),
  );
}

function byRowId(a: Row, b: Row): number {
  return String(a.id).localeCompare(String(b.id));
}

/**
 * What a map's lists of pins, routes, regions, and layers don't say: digests
 * of each route's and region's points, so the history can tell a reshaped one
 * from an unchanged one without storing or listing coordinates, and of the
 * regions' colors, the layers' order, and which layer everything is on; and
 * when regions take on their shapes.
 */
function mapView(snapshot: RecordSnapshot): Row {
  const rowsOf = (table: Table) =>
    [...(snapshot.rows[table] ?? [])].sort(byRowId);
  const shapes = (rows: Row[], points: string) =>
    Object.fromEntries(
      rows.map((row) => [String(row.id), digestOf(row[points])]),
    );
  const routes = rowsOf("mapRoute");
  const regions = rowsOf("mapRegion");
  const pins = [...(snapshot.rows.mapPlacement ?? [])].map((row) => ({
    id: row.entityId,
    layerId: row.layerId,
  }));
  return {
    routeShapes: shapes(routes, "waypoints"),
    regionShapes: Object.fromEntries(
      regions.map((region) => [
        String(region.id),
        digestOf(
          rowsOf("mapRegionShape")
            .filter((shape) => shape.regionId === region.id)
            .map((shape) => [shape.id, shape.points]),
        ),
      ]),
    ),
    regionTimes: rowsOf("mapRegionShape")
      .filter((shape) => !shape.fromTimelineStart)
      .map((shape) => regionTimeView(snapshot, shape))
      .sort(),
    regionColors: digestOf(regions.map((row) => [row.id, row.color])),
    layerOrder: digestOf(
      rowsOf("mapLayer")
        .sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder))
        .map((row) => row.id),
    ),
    contentLayers: digestOf(
      [...pins.sort(byRowId), ...routes, ...regions]
        .filter((row) => row.layerId != null)
        .map((row) => [row.id, row.layerId]),
    ),
  };
}

/**
 * The secret sections of a record's text for the history view, named by the
 * start of their words, with digests that show a change past it. Ordered by
 * id, so that an edit doesn't reorder them.
 */
function sectionsView(rows: Row[]): Row {
  const sections = [...rows].sort(byRowId);
  return {
    sections: sections.map(
      (row) => excerptOf(String(row.body)) || "(no text yet)",
    ),
    sectionTexts: sections.map((row) => textDigest(String(row.body))),
  };
}

/**
 * A plot structure's beats for the history view, by name, with a digest that
 * shows a change to a beat's guidance or usual position.
 */
function beatsView(stored: unknown): Row {
  const beats = Array.isArray(stored) ? (stored as Row[]) : [];
  return {
    beats: beats.map((beat) => String(beat.name)),
    beatDetails: digestOf(
      beats.map((beat) => [beat.guidance, beat.targetPosition]),
    ),
  };
}

const NODE_KIND: Record<string, string> = {
  STEP: "Step",
  CHOICE: "Choice",
  CONVERSATION: "Conversation",
  ENDING: "Ending",
};

/**
 * A quest's flowchart for the history view: its cards and paths by name,
 * ordered by id so that a rename in the text doesn't reorder them, and
 * digests that show a move or a change to what a card links to or makes
 * true. With `parts`, only the cards and paths with those ids are listed.
 */
function flowchartView(
  snapshot: RecordSnapshot,
  parts?: ReadonlySet<string>,
): Row {
  const listed = (row: Row) => !parts || parts.has(String(row.id));
  // An UPDATE's stored restore data lacks the rows it didn't change, but a
  // view is always made from a whole capture.
  const allNodes = snapshot.rows.questNode ?? [];
  const nodes = allNodes.filter(listed).sort(byRowId);
  const paths = (snapshot.rows.questPath ?? []).filter(listed).sort(byRowId);
  const characters = snapshot.rows.questNodeCharacter ?? [];
  const cardName = (node: Row) =>
    node.kind === "CONVERSATION"
      ? labelOf(snapshot, node.conversationId)
      : String(node.title || "Untitled card");
  const names = new Map(allNodes.map((node) => [node.id, cardName(node)]));
  return {
    cards: nodes.map(
      (node) => `${cardName(node)} (${NODE_KIND[String(node.kind)]})`,
    ),
    cardDescriptions: nodes.map((node) =>
      textDigest(String(node.description ?? "")),
    ),
    cardLinks: digestOf(
      nodes.map((node) => [
        node.id,
        node.locationId,
        node.timelineEventId,
        characters
          .filter((row) => row.nodeId === node.id)
          .map((row) => String(row.entityId))
          .sort(),
      ]),
    ),
    cardLayout: digestOf(nodes.map((node) => [node.id, node.x, node.y])),
    paths: paths.map((path) => {
      const to = path.toNodeId ? names.get(path.toNodeId) : "nowhere yet";
      const ends = `${names.get(path.fromNodeId)} to ${to}`;
      return path.label ? `${String(path.label)} (${ends})` : ends;
    }),
    pathOrder: digestOf(paths.map((path) => [path.id, path.sortOrder])),
    conditions: digestOf([
      nodes.map((node) => [node.id, node.makesTrue]),
      paths.map((path) => [path.id, path.onlyIf, path.makesTrue]),
    ]),
  };
}

/** A conversation's lines for the history view; see flowchartView. */
function linesView(snapshot: RecordSnapshot, parts?: ReadonlySet<string>): Row {
  const allLines = snapshot.rows.conversationLine ?? [];
  const lines = allLines
    .filter((line) => !parts || parts.has(String(line.id)))
    .sort(byRowId);
  const byId = new Map(allLines.map((line) => [line.id, line]));
  const textOf = (line: Row | undefined) =>
    excerptOf(String(line?.text || "(no text yet)"));
  const phrase = (line: Row) => {
    const text = textOf(line);
    switch (line.kind) {
      case "REPLY":
        return `Reply: ${text}`;
      case "ENDING":
        return `Ending: ${text}`;
      case "JUMP":
        return `Jump to: ${textOf(byId.get(line.goesToId))}`;
      case "CHECK":
        return `Check: ${text}${line.difficulty ? ` ${String(line.difficulty)}` : ""}`;
      case "SECTION":
        return `Section: ${text}`;
      default:
        return line.speakerId
          ? `${labelOf(snapshot, line.speakerId)}: ${text}`
          : text;
    }
  };
  return {
    lines: lines.map(phrase),
    // A change past the end of a line's excerpt shows only here.
    lineTexts: lines.map((line) => textDigest(String(line.text))),
    lineDirections: digestOf(lines.map((line) => [line.id, line.direction])),
    lineOrder: digestOf(
      lines.map((line) => [
        line.id,
        line.parentId,
        line.sortOrder,
        line.outcome,
      ]),
    ),
    conditions: digestOf(
      lines.map((line) => [line.id, line.onlyIf, line.makesTrue]),
    ),
  };
}

function bySequence(a: Row, b: Row): number {
  return (
    Number(a.sequenceNumber) - Number(b.sequenceNumber) ||
    String(a.id).localeCompare(String(b.id))
  );
}

/**
 * An outline as names in order, for the history UI: a work's chapters with
 * their scenes in parentheses, or a plotline's plot points.
 */
function outlineView(snapshot: RecordSnapshot): Row {
  const name = (id: unknown) => labelOf(snapshot, id);
  if (snapshot.model === "LoreCategoryOrder") {
    return {
      name: "Lore category order",
      categories: [...(snapshot.rows.loreCategory ?? [])]
        .sort(
          (a, b) =>
            Number(a.sortOrder) - Number(b.sortOrder) ||
            String(a.id).localeCompare(String(b.id)),
        )
        .map((c) => name(c.id)),
    };
  }
  if (snapshot.model === "PlotlineOutline") {
    return {
      name: name(snapshot.targetId),
      plotPoints: [...(snapshot.rows.plotPoint ?? [])]
        .sort(bySequence)
        .map((p) => name(p.id)),
    };
  }
  const scenes = snapshot.rows.scene ?? [];
  return {
    title: name(snapshot.targetId),
    chapters: [...(snapshot.rows.chapter ?? [])]
      .sort(bySequence)
      .map((chapter) => {
        const inChapter = scenes
          .filter((sc) => sc.chapterId === chapter.id)
          .sort(bySequence)
          .map((sc) => name(sc.id));
        return inChapter.length
          ? `${name(chapter.id)} (${inChapter.join(" / ")})`
          : name(chapter.id);
      }),
  };
}

// ── Reversal ──────────────────────────────────────────────────────────────

type Nouns = typeof NOUN;

/**
 * What a snapshot's tables are called in a message about it: a work and a
 * chapter name the work's parts by its format.
 */
async function nounsFor(tx: Tx, snapshot: RecordSnapshot): Promise<Nouns> {
  let format: WorkFormat | undefined;
  if (snapshot.model === "Work") {
    format = mainRowOf(snapshot).format as WorkFormat | undefined;
  } else if (snapshot.model === "Chapter") {
    const work = await tx.work.findUnique({
      where: { id: String(mainRowOf(snapshot).workId) },
      select: { format: true },
    });
    format = work?.format;
  }
  if (!format) return NOUN;
  const { one, many } = partNouns(format);
  return { ...NOUN, chapter: [one, many] };
}

function countPhrase(nouns: Nouns, table: Table, count: number): string {
  return `${count} ${nouns[table][count === 1 ? 0 : 1]}`;
}

function listPhrase(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * Every foreign key in the rows about to be written must point at a row that
 * exists or is part of the same restore. A missing one means the record can
 * only be restored partially, so the whole undo is refused.
 */
async function assertDependencies(
  tx: Tx,
  toWrite: TableRows,
  labels: Record<string, string>,
): Promise<void> {
  const missing: string[] = [];
  for (const [table, rows] of eachTable(toWrite)) {
    for (const [field, target, targetKey] of FOREIGN_KEYS[table] ?? []) {
      const inBatch = new Set(
        (toWrite[target] ?? []).map((r) => String(r[targetKey])),
      );
      const needed = [
        ...new Set(
          rows
            .map((r) => r[field])
            .filter((v): v is string => typeof v === "string")
            .filter((v) => !inBatch.has(v)),
        ),
      ];
      if (!needed.length) continue;
      const found = await db(tx, target).findMany({
        where: { [targetKey]: { in: needed } },
        select: { [targetKey]: true },
      });
      const present = new Set(found.map((r) => String(r[targetKey])));
      for (const value of needed) {
        if (present.has(value)) continue;
        const name = labels[value];
        missing.push(
          name ? `the ${NOUN[target][0]} "${name}"` : `a ${NOUN[target][0]}`,
        );
      }
    }
  }
  if (missing.length) {
    const unique = [...new Set(missing)];
    throw new ConflictException(
      `This change can't be undone: it depends on ${listPhrase(unique)}, which ${unique.length === 1 ? "no longer exists" : "no longer exist"}. Restore ${unique.length === 1 ? "it" : "them"} first.`,
    );
  }
}

// Self-referencing parents the domain keeps acyclic.
const HIERARCHIES: { table: Table; key: string; parent: string }[] = [
  { table: "loreArticle", key: "id", parent: "parentArticleId" },
  { table: "plotline", key: "id", parent: "parentPlotlineId" },
  { table: "organization", key: "entityId", parent: "parentOrgId" },
];

const ENTITY_NOUN: Record<string, string> = {
  CHARACTER: "character",
  LOCATION: "location",
  ORGANIZATION: "organization",
  ITEM: "item",
};

async function recordName(
  tx: Tx,
  table: Table,
  id: string,
  toWrite: TableRows,
): Promise<string> {
  const [source, field] = NAME_SOURCE[table]!;
  const inBatch = toWrite[source]?.find((r) => r.id === id);
  if (inBatch) return String(inBatch[field]);
  const [row] = await db(tx, source).findMany({
    where: { id },
    select: { [field]: true },
  });
  return String(row?.[field] ?? id);
}

/**
 * The parent links a restore would write, together with the ones already
 * stored, must not form a loop (an article inside its own descendant).
 */
async function assertNoCycles(
  tx: Tx,
  toWrite: TableRows,
  pointers: PointerRestore[],
): Promise<void> {
  for (const h of HIERARCHIES) {
    const planned = new Map<string, string | null>();
    for (const row of toWrite[h.table] ?? []) {
      planned.set(String(row[h.key]), (row[h.parent] as string | null) ?? null);
    }
    for (const p of pointers) {
      if (p.table !== h.table || p.field !== h.parent) continue;
      for (const key of p.keys) planned.set(key, p.value);
    }
    if (!planned.size) continue;

    const stored = new Map<string, string | null>();
    const parentOf = async (id: string): Promise<string | null> => {
      if (planned.has(id)) return planned.get(id)!;
      if (!stored.has(id)) {
        const [row] = await db(tx, h.table).findMany({
          where: { [h.key]: id },
          select: { [h.parent]: true },
        });
        stored.set(id, (row?.[h.parent] as string | null) ?? null);
      }
      return stored.get(id)!;
    };

    for (const node of planned.keys()) {
      const seen = new Set<string>();
      let current = await parentOf(node);
      while (current && !seen.has(current)) {
        if (current === node) {
          const name = await recordName(tx, h.table, node, toWrite);
          throw new ConflictException(
            `This change can't be undone: it would make the ${NOUN[h.table][0]} "${name}" its own ancestor.`,
          );
        }
        seen.add(current);
        current = await parentOf(current);
      }
    }
  }
}

/**
 * Entity names are unique per type (and per custom type for items), and lore
 * category names per project, ignoring case, so a list never shows two
 * entries a person cannot tell apart.
 */
async function assertNamesAvailable(tx: Tx, toWrite: TableRows): Promise<void> {
  const categories = toWrite.loreCategory ?? [];
  const restoringCategoryIds = categories.map((c) => String(c.id));
  for (const category of categories) {
    const clash = await tx.loreCategory.findFirst({
      where: {
        projectId: String(category.projectId),
        name: { equals: String(category.name).trim(), mode: "insensitive" },
        id: { notIn: restoringCategoryIds },
      },
      select: { name: true },
    });
    if (clash) {
      throw new ConflictException(
        `This change can't be undone: another lore category is already called "${clash.name}". Rename it first.`,
      );
    }
  }

  const entities = toWrite.entity ?? [];
  const restoringIds = entities.map((e) => String(e.id));
  for (const entity of entities) {
    const itemTypeId =
      (toWrite.item?.find((i) => i.entityId === entity.id)?.itemTypeId as
        string | null | undefined) ?? null;
    const clash = await tx.entity.findFirst({
      where: {
        projectId: String(entity.projectId),
        type: entity.type as Prisma.EntityWhereInput["type"],
        name: { equals: String(entity.name).trim(), mode: "insensitive" },
        id: { notIn: restoringIds },
        ...(entity.type === "ITEM" && { item: { is: { itemTypeId } } }),
      },
      select: { name: true },
    });
    if (clash) {
      throw new ConflictException(
        `This change can't be undone: another ${ENTITY_NOUN[String(entity.type)] ?? "entity"} is already called "${clash.name}". Rename it first.`,
      );
    }
  }
}

/**
 * Other names in history recorded before their slug form was stored have no
 * slug; they get the one a save would give them, so their address works.
 */
function withNameSlugs(table: Table, row: Row): Row {
  if (table !== "entityName" || row.slug != null) return row;
  return { ...row, slug: slugify(String(row.name)) };
}

/**
 * Gives a row from an entry recorded before its table had a projectId (see
 * WORLD_COPY_MODELS) the world it was recorded in. A ledger entry only ever
 * holds rows of its own world, and the foreign keys refuse the insert if a
 * linked record is in another one.
 */
function withProjectId(table: Table, row: Row, projectId: string): Row {
  if (!WORLD_COPY_TABLES.has(table) || row.projectId != null) return row;
  return { ...row, projectId };
}

/** Tables whose ids come from the client, which may have used one again. */
const CLIENT_ID_TABLES = new Set<Table>([
  "conversationLine",
  "questNode",
  "questPath",
  "textSection",
]);

async function insertRows(
  tx: Tx,
  projectId: string,
  rows: TableRows,
): Promise<void> {
  for (const table of INSERT_ORDER) {
    const list = rows[table];
    if (!list?.length) continue;
    if (table === "textSection") {
      // These come back with the grants of the change that is undone. What was
      // kept for another way back (see removed-sections.ts) is out of date.
      await tx.removedSection.deleteMany({
        where: { id: { in: list.map((row) => String(row.id)) } },
      });
    }
    try {
      await db(tx, table).createMany({
        data: list.map((r) =>
          writable(
            table,
            withProjectId(table, withNameSlugs(table, r), projectId),
          ),
        ),
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new ConflictException(
          CLIENT_ID_TABLES.has(table)
            ? `This change can't be undone: another ${NOUN[table][0]} now has the same id. Delete it first.`
            : `This change can't be undone: another ${NOUN[table][0]} now uses the same name or slug. Rename it first.`,
        );
      }
      // A route's ends are checked by the database, against pins
      // (map_placements), which assertDependencies can't name.
      if (
        table === "mapRoute" &&
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2003"
      ) {
        throw new ConflictException(
          "This change can't be undone: a route ends at a pin that was removed since. Place the pin again first.",
        );
      }
      throw err;
    }
  }
}

export function mergeRows(...groups: TableRows[]): TableRows {
  const merged: TableRows = {};
  for (const [table, rows] of eachTable(...groups)) {
    const seen = new Set(
      (merged[table] ?? []).map((r) => JSON.stringify(keyWhere(table, r))),
    );
    const fresh = rows.filter((r) => {
      const key = JSON.stringify(keyWhere(table, r));
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    merged[table] = [...(merged[table] ?? []), ...fresh];
  }
  return merged;
}

/**
 * The former slugs of a deleted entity that can lead to it again. A slug
 * another entity uses now, or that has since been recorded as another
 * entity's former slug, stays with that entity, and the undo goes ahead
 * without it.
 */
async function restorableFormerSlugs(tx: Tx, rows: Row[]): Promise<Row[]> {
  const restorable: Row[] = [];
  for (const row of rows) {
    const projectId = String(row.projectId);
    const slug = String(row.slug);
    const inUse = await tx.entity.findFirst({
      where: { projectId, slug, id: { not: String(row.entityId) } },
      select: { id: true },
    });
    const recorded = await tx.entityFormerSlug.findUnique({
      where: { projectId_slug: { projectId, slug } },
      select: { id: true },
    });
    if (!inUse && !recorded) restorable.push(row);
  }
  return restorable;
}

/**
 * The grants of a restore that can go back. A grant whose player has left
 * since the change was recorded stays gone, even when they were invited
 * again, and so does one about a section that no longer exists.
 */
export async function restorableGrants(
  tx: Tx,
  toWrite: TableRows,
  recordedAt: Date,
): Promise<Row[]> {
  const grants = toWrite.knowledgeGrant ?? [];
  const idsOf = (column: string) => [
    ...new Set(
      grants.flatMap((row) => (row[column] ? [String(row[column])] : [])),
    ),
  ];
  const memberIds = idsOf("memberId");
  const members = memberIds.length
    ? await tx.worldMember.findMany({
        where: {
          id: { in: memberIds },
          status: { not: "REMOVED" },
          OR: [{ rejoinedAt: null }, { rejoinedAt: { lte: recordedAt } }],
        },
        select: { id: true },
      })
    : [];
  const sectionIds = idsOf("sectionId");
  const sections = sectionIds.length
    ? await tx.textSection.findMany({
        where: { id: { in: sectionIds } },
        select: { id: true },
      })
    : [];
  const present = new Set(
    [...members, ...sections, ...(toWrite.textSection ?? [])].map((row) =>
      String(row.id),
    ),
  );
  return grants.filter((row) =>
    [row.memberId, row.sectionId].every(
      (id) => id == null || present.has(String(id)),
    ),
  );
}

/**
 * A status change's, other name's, relationship's, or map region shape's link
 * to a timeline event.
 */
interface EventLink {
  field: string;
  date: string;
  dateValue: string;
  dateWritten: string;
  /**
   * The event the bound lost to a delete; see EntityStatus.detachedEventId.
   * Null where no column records it, and a pointer links the row again.
   */
  detached: string | null;
  /** The end of a period, which keeps an event's end date. */
  end: boolean;
}

/** The world's players' present; see Project.playersNowEventId. */
const PLAYERS_NOW_LINK: EventLink = {
  field: "playersNowEventId",
  date: "playersNowDate",
  dateValue: "playersNowValue",
  dateWritten: "playersNowWritten",
  detached: null,
  end: false,
};

const EVENT_LINKS: Partial<Record<Table, EventLink[]>> = {
  mapRegionShape: [
    {
      field: "startEventId",
      date: "startDate",
      dateValue: "startDateValue",
      dateWritten: "startDateWritten",
      detached: "startDetachedEventId",
      end: false,
    },
  ],
  project: [PLAYERS_NOW_LINK],
  knowledgeGrant: [
    {
      field: "fromEventId",
      date: "fromDate",
      dateValue: "fromDateValue",
      dateWritten: "fromDateWritten",
      detached: "fromDetachedEventId",
      end: false,
    },
  ],
  entityStatus: [
    {
      field: "eventId",
      date: "date",
      dateValue: "dateValue",
      dateWritten: "dateWritten",
      detached: "detachedEventId",
      end: false,
    },
  ],
  entityName: [
    {
      field: "startEventId",
      date: "startDate",
      dateValue: "startDateValue",
      dateWritten: "startDateWritten",
      detached: "startDetachedEventId",
      end: false,
    },
    {
      field: "endEventId",
      date: "endDate",
      dateValue: "endDateValue",
      dateWritten: "endDateWritten",
      detached: "endDetachedEventId",
      end: true,
    },
  ],
  relationship: [
    {
      field: "startEventId",
      date: "startDate",
      dateValue: "startDateValue",
      dateWritten: "startDateWritten",
      detached: "startDetachedEventId",
      end: false,
    },
    {
      field: "endEventId",
      date: "endDate",
      dateValue: "endDateValue",
      dateWritten: "endDateWritten",
      detached: "endDetachedEventId",
      end: true,
    },
  ],
};

/**
 * The filter that keeps one project's rows of a table in EVENT_LINKS. Names
 * and status changes belong to a project through their entity.
 */
const EVENT_LINK_SCOPE: Partial<Record<Table, (projectId: string) => Row>> = {
  mapRegionShape: (projectId) => ({ projectId }),
  entityStatus: (projectId) => ({ entity: { projectId } }),
  entityName: (projectId) => ({ entity: { projectId } }),
  relationship: (projectId) => ({ projectId }),
  knowledgeGrant: (projectId) => ({ projectId }),
};

/** The date columns an event delete copies into a row linked by `link`. */
function copiedDates(event: Row, link: EventLink): Row {
  const dates = Object.fromEntries(
    Object.keys(eventDatesSelect).map((column) => [
      column,
      event[column] ?? null,
    ]),
  ) as unknown as EventDates;
  const kept = link.end ? lastDateOf(dates) : startOf(dates);
  return {
    [link.date]: kept.date,
    [link.dateValue]: kept.dateValue,
    [link.dateWritten]: kept.dateWritten,
  };
}

/**
 * The event as it was when it was last removed, by a delete or by undoing
 * its creation, from the history. Null when the history has no such entry.
 */
async function removedEvent(
  tx: Tx,
  projectId: string,
  eventId: string,
): Promise<Row | null> {
  const removal = await tx.ledgerEntry.findFirst({
    where: {
      projectId,
      targetModel: "TimelineEvent",
      targetId: eventId,
      OR: [
        { operation: "DELETE" },
        { operation: "UNDO", afterData: { equals: Prisma.JsonNull } },
      ],
    },
    orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
    select: { beforeData: true },
  });
  const event = removal?.beforeData;
  return event && typeof event === "object" && !Array.isArray(event)
    ? (event as Row)
    : null;
}

/**
 * Rows from the history as they can be written now: linked to the events that
 * exist (see reconcileEventLinks) and placed by today's calendar (see
 * fitDates).
 */
async function rowsToRestore(
  tx: Tx,
  projectId: string,
  rows: TableRows,
): Promise<TableRows> {
  const linked = await reconcileEventLinks(tx, projectId, rows);
  if (!holdDates(linked)) return linked;
  const project = await tx.project.findUniqueOrThrow({
    where: { id: projectId },
    select: calendarSelect,
  });
  // The restore can bring back the world's earlier calendar.
  const restored = { ...project, ...linked.project?.[0] };
  return fitDates(linked, statusCalendarOf(restored));
}

/**
 * Status changes, other names, relationships, grants, and the players'
 * present about to be restored,
 * linked to timeline events the way an event delete and its undo leave them,
 * so their events never block an undo:
 * - A row linked to an event that is gone keeps the event's date, taken from
 *   the history entry that removed the event (its delete, or the undo of its
 *   creation), loses the link, and records the event as detached, as the
 *   event's delete does to rows that exist at the time. Without that history
 *   entry the row is left as it is, and the undo is refused as before.
 * - A row still marked as detached from an event that exists again is
 *   linked to it, as undoing the event's delete does to rows that exist at
 *   the time. A row the author moved or linked elsewhere has no marker and
 *   stays where it is; so does a row from history recorded before markers
 *   existed.
 * Returns new rows; the snapshot is not changed.
 */
async function reconcileEventLinks(
  tx: Tx,
  projectId: string,
  rows: TableRows,
): Promise<TableRows> {
  const linked = new Set<string>();
  for (const [table, list] of eachTable(rows)) {
    for (const link of EVENT_LINKS[table] ?? []) {
      for (const row of list) {
        if (typeof row[link.field] === "string") {
          linked.add(row[link.field] as string);
        }
      }
    }
  }
  const restoring = new Set(
    (rows.timelineEvent ?? []).map((row) => String(row.id)),
  );
  const present = new Set(
    (
      await tx.timelineEvent.findMany({
        where: { id: { in: [...linked] } },
        select: { id: true },
      })
    ).map((event) => event.id),
  );
  const eventExists = async (id: string) =>
    restoring.has(id) ||
    present.has(id) ||
    (await tx.timelineEvent.count({ where: { id } })) > 0;

  const out: TableRows = { ...rows };
  for (const table of Object.keys(EVENT_LINKS) as Table[]) {
    const list = rows[table];
    if (!list?.length) continue;
    out[table] = [];
    for (const original of list) {
      const row = { ...original };
      for (const link of EVENT_LINKS[table]!) {
        const eventId = row[link.field];
        if (typeof eventId === "string") {
          if (await eventExists(eventId)) {
            // A marker left on a linked bound (by an older release) means
            // nothing; it is dropped.
            if (link.detached) row[link.detached] = null;
            continue;
          }
          const event = await removedEvent(tx, projectId, eventId);
          if (!event) continue;
          Object.assign(
            row,
            { [link.field]: null },
            link.detached && { [link.detached]: eventId },
            copiedDates(event, link),
          );
        } else if (link.detached) {
          const detached = row[link.detached];
          if (typeof detached === "string" && (await eventExists(detached))) {
            Object.assign(row, {
              [link.field]: detached,
              [link.detached]: null,
            });
          }
        }
      }
      out[table].push(row);
    }
  }
  return out;
}

/** The history entry a snapshot is restored from, with its place in the history. */
export interface LedgerPlace {
  projectId: string;
  createdAt: Date;
  sequence: bigint;
}

/** The kinds of record a grant's column names. */
const GRANT_RECORDS = {
  entityId: "Entity",
  loreArticleId: "LoreArticle",
  timelineEventId: "TimelineEvent",
  eraId: "Era",
  relationshipId: "Relationship",
  questId: "Quest",
} as const satisfies Record<string, LedgerModel>;

/**
 * The record a grant is about: the one in whose history it is (see
 * grantsAbout). Undefined when it isn't stored.
 */
async function recordOfGrant(
  tx: Tx,
  projectId: string,
  grant: Row,
): Promise<RecordRef | undefined> {
  const refOf = (row: object | null): RecordRef | undefined => {
    for (const [column, model] of Object.entries(GRANT_RECORDS)) {
      const id = (row as Row | null)?.[column];
      if (typeof id === "string") return { projectId, model, targetId: id };
    }
    return undefined;
  };
  const byId = (id: unknown) => ({ where: { id: String(id) } });
  if (grant.sectionId) {
    return refOf(await tx.textSection.findUnique(byId(grant.sectionId)));
  }
  if (grant.entityNameId) {
    return refOf(await tx.entityName.findUnique(byId(grant.entityNameId)));
  }
  if (grant.entityStatusId) {
    return refOf(await tx.entityStatus.findUnique(byId(grant.entityStatusId)));
  }
  return refOf(grant);
}

/**
 * The records that a delete's grants are about. Undoing the delete reads
 * their history to decide which grants go back, so it locks them.
 */
export async function recordsOfGrants(
  tx: Tx,
  projectId: string,
  restoreData: unknown,
): Promise<RecordRef[]> {
  const stored = restoreData as StoredRestore | null;
  const records: RecordRef[] = [];
  for (const grant of stored?.knowledge?.cascade.knowledgeGrant ?? []) {
    const ref = await recordOfGrant(tx, projectId, grant);
    if (ref) records.push(ref);
  }
  return records;
}

/** Grants to put back with a deleted record, and why others stay gone. */
interface ReturningGrants {
  kept: Row[];
  notices: string[];
}

/**
 * Of the grants a delete removed, those that still give what they gave.
 * Deleting a character removes what it knows about other records, which can
 * change before the character comes back. A grant stays gone when:
 *
 * - an older change that shared the record with the character was undone since.
 *   That undo found no grant to remove, so nothing else shows that it took the
 *   sharing away.
 * - it is about a secret section whose words aren't those the character knew.
 * - an undo or a restore since brought back earlier words of what it is about,
 *   which it left shared with nobody.
 *
 * It also stays gone when the history can't tell. The notices say so to the
 * person who undoes the delete, who can share the record again.
 */
async function grantsStillGiven(
  tx: Tx,
  deletion: LedgerPlace,
  grants: Row[],
): Promise<ReturningGrants> {
  const about = new Map<string, { ref: RecordRef; grants: Row[] }>();
  const kept: Row[] = [];
  for (const grant of grants) {
    const ref = await recordOfGrant(tx, deletion.projectId, grant);
    if (!ref) {
      kept.push(grant);
      continue;
    }
    const key = `${ref.model}:${ref.targetId}`;
    if (!about.has(key)) about.set(key, { ref, grants: [] });
    about.get(key)!.grants.push(grant);
  }
  const notices: string[] = [];
  for (const [, { ref, grants }] of [...about].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    const changes = await changesSince(tx, deletion, ref);
    const broughtBack = await broughtBackSince(
      tx,
      deletion,
      ref.targetId,
      grants.map(grantKey),
    );
    for (const grant of grants) {
      const reason = whyNotGiven(
        deletion,
        grant,
        changes,
        !broughtBack.has(grantKey(grant)) &&
          (!grant.sectionId ||
            (await sectionWordsKept(
              tx,
              ref,
              String(grant.sectionId),
              changes,
            ))),
      );
      if (!reason) {
        kept.push(grant);
        continue;
      }
      const notice = `Not shared again: ${await grantSubject(tx, ref, grant)}, because ${reason}.`;
      if (!notices.includes(notice)) notices.push(notice);
    }
  }
  return { kept, notices };
}

interface ChangeSince {
  operation: string;
  beforeData: unknown;
  afterData: unknown;
  undoOfEntryId: string | null;
  /** The entry an UNDO reversed; undefined once the history lost it. */
  undone?: {
    createdAt: Date;
    sequence: bigint;
    restoreData: unknown;
  };
}

/** A record's history since a delete, oldest first. */
async function changesSince(
  tx: Tx,
  deletion: LedgerPlace,
  ref: RecordRef,
): Promise<ChangeSince[]> {
  const changes = await tx.ledgerEntry.findMany({
    where: {
      projectId: ref.projectId,
      targetModel: ref.model,
      targetId: ref.targetId,
      OR: [
        { createdAt: { gt: deletion.createdAt } },
        {
          createdAt: deletion.createdAt,
          sequence: { gt: deletion.sequence },
        },
      ],
    },
    orderBy: [{ createdAt: "asc" }, { sequence: "asc" }],
    select: {
      operation: true,
      beforeData: true,
      afterData: true,
      undoOfEntryId: true,
    },
  });
  const undone = new Map(
    (
      await tx.ledgerEntry.findMany({
        where: {
          id: { in: changes.flatMap((change) => change.undoOfEntryId ?? []) },
        },
        select: {
          id: true,
          createdAt: true,
          sequence: true,
          restoreData: true,
        },
      })
    ).map((entry) => [entry.id, entry]),
  );
  return changes.map((change) => ({
    ...change,
    undone: undone.get(change.undoOfEntryId ?? ""),
  }));
}

function whyNotGiven(
  deletion: LedgerPlace,
  grant: Row,
  changes: ChangeSince[],
  wordsKept: boolean,
): string | null {
  if (changes.some((change) => tookAway(deletion, grant, change))) {
    return "sharing it was undone since the deletion";
  }
  return wordsKept ? null : "its words may have changed since the deletion";
}

/** Whether a change is the undo of an older one that gave the grant. */
function tookAway(
  deletion: LedgerPlace,
  grant: Row,
  { operation, undone }: ChangeSince,
): boolean {
  if (operation !== "UNDO") return false;
  if (!undone) return true;
  // A change made after the delete never had the grant.
  const older =
    undone.createdAt < deletion.createdAt ||
    (undone.createdAt.getTime() === deletion.createdAt.getTime() &&
      undone.sequence < deletion.sequence);
  const stored = undone.restoreData as StoredRestore | null;
  const earlier = stored?.knowledge?.rows.knowledgeGrant;
  return (
    older &&
    earlier !== undefined &&
    !earlier.some((row) => row.id === grant.id)
  );
}

/**
 * Whether a section has the words it had at the delete, which are those before
 * the first of these changes to its record, and no undo changed them since: a
 * section whose words an undo brings back is shared with nobody, even when
 * they are the words the character knew. False when the history can't tell.
 *
 * Automatic saves after the delete start a new entry, so an older one never
 * holds later words: the delete changed who knows the record, and a sitting
 * goes on only while the record is as it left it.
 */
async function sectionWordsKept(
  tx: Tx,
  ref: RecordRef,
  sectionId: string,
  changes: ChangeSince[],
): Promise<boolean> {
  const [first] = changes;
  if (!first) return true;
  if (!isSectionModel(ref.model)) return false;
  const section = await tx.textSection.findUnique({
    where: { id: sectionId },
    select: { body: true },
  });
  const model = ref.model;
  const digestIn = (view: unknown) => digestsById(model, view)?.get(sectionId);
  return (
    section !== null &&
    digestIn(first.beforeData) === textDigest(section.body) &&
    changes.every(
      ({ operation, beforeData, afterData }) =>
        operation !== "UNDO" || digestIn(beforeData) === digestIn(afterData),
    )
  );
}

/** 'a secret section of the lore article "Tides"' */
async function grantSubject(
  tx: Tx,
  ref: RecordRef,
  grant: Row,
): Promise<string> {
  const [table, field] = NAME_SOURCE[MAIN_TABLE[ref.model]] ?? [];
  const [row] = table ? await rowsWhere(tx, table, { id: ref.targetId }) : [];
  const name = row?.[field!];
  const record = `the ${recordNoun(ref.model)}${name ? ` "${String(name)}"` : ""}`;
  if (grant.sectionId) return `a secret section of ${record}`;
  if (grant.entityNameId) return `another name of ${record}`;
  if (grant.entityStatusId) return `a status change of ${record}`;
  return record;
}

/** Names what a grant is about, the same for every grant about it. */
export function grantKey(grant: Row): string {
  const column = GRANT_TARGET_COLUMNS.find((name) => grant[name] != null);
  return `${column}:${String(column && grant[column])}`;
}

/** Deletes every grant about these things (see grantKey). */
export async function stopSharing(
  tx: Tx,
  projectId: string,
  keys: ReadonlySet<string>,
): Promise<void> {
  const ids = new Map<string, string[]>();
  for (const key of keys) {
    const at = key.indexOf(":");
    const column = key.slice(0, at);
    ids.set(column, [...(ids.get(column) ?? []), key.slice(at + 1)]);
  }
  await tx.knowledgeGrant.deleteMany({
    where: {
      projectId,
      OR: [...ids].map(([column, values]) => ({ [column]: { in: values } })),
    },
  });
}

/** Restore data that puts nothing back. */
export function emptyRestore({
  model,
  targetId,
}: Pick<RecordSnapshot, "model" | "targetId">): RecordSnapshot {
  return {
    model,
    targetId,
    rows: {},
    cascade: {},
    pointers: [],
    labels: {},
  };
}

/**
 * The restore data of an undo, or of the restore of an older version, that
 * also names, by grantKey, what it left shared with nobody. It is the only
 * record of that where nobody knew the thing at the time.
 */
export function withUnshared(
  stored: StoredRestore,
  unshared: ReadonlySet<string>,
): StoredRestore {
  return { ...stored, unshared: [...unshared].sort() };
}

/**
 * Which of these things of one record (see grantKey) an undo, or the restore
 * of an older version, since the entry left shared with nobody. Undoing the
 * entry must not write back who knew them before: an entry that changed who
 * knows any part of its record holds all of the record's earlier grants.
 *
 * An undo can do so from another record's entry, such as a relationship's. A
 * restore only does it to sections of its own record.
 */
export async function broughtBackSince(
  tx: Tx,
  entry: LedgerPlace,
  recordId: string,
  keys: string[],
): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const found = await tx.$queryRaw<{ key: string }[]>`
    SELECT DISTINCT thing AS key
    FROM "ledger_entries" l,
      jsonb_array_elements_text(
        CASE jsonb_typeof(l."restoreData"->'unshared')
          WHEN 'array' THEN l."restoreData"->'unshared'
        END) AS thing
    WHERE l."projectId" = ${entry.projectId}
      AND (l."operation" = 'UNDO'
        OR (l."operation" = 'UPDATE' AND l."targetId" = ${recordId}))
      AND l."sequence" > ${entry.sequence}
      AND thing = ANY(${keys}::text[])`;
  return new Set(found.map(({ key }) => key));
}

/**
 * Which grants the undo of a delete puts back: those of members and sections
 * that are still there, about things the undo doesn't leave shared with nobody
 * (see planUnsharing), that still give what they gave.
 */
export async function grantsOfDeleted(
  tx: Tx,
  entry: LedgerPlace,
  rows: TableRows,
  unshared: ReadonlySet<string>,
): Promise<ReturningGrants> {
  const restorable = await restorableGrants(tx, rows, entry.createdAt);
  return grantsStillGiven(
    tx,
    entry,
    restorable.filter((grant) => !unshared.has(grantKey(grant))),
  );
}

/**
 * Reverses a DELETE: re-inserts the record and everything the delete removed,
 * except grants that no longer give what they gave, and those about the
 * things in `unshared` (see planUnsharing). Returns a sentence for each grant
 * that no longer gives what it gave.
 */
export async function restoreDeleted(
  tx: Tx,
  entry: LedgerPlace,
  snapshot: RecordSnapshot,
  unshared: ReadonlySet<string>,
): Promise<string[]> {
  const { projectId } = entry;
  const main = MAIN_TABLE[snapshot.model];
  const mainRow = mainRowOf(snapshot);
  const existing = await db(tx, main).findMany({
    where: keyWhere(main, mainRow),
  });
  if (existing.length) {
    const nouns = await nounsFor(tx, snapshot);
    throw new ConflictException(
      `This change can't be undone: the ${nouns[main][0]} already exists again.`,
    );
  }

  const toWrite = await rowsToRestore(
    tx,
    projectId,
    mergeRows(snapshot.rows, snapshot.cascade),
  );
  if (toWrite.entityFormerSlug) {
    toWrite.entityFormerSlug = await restorableFormerSlugs(
      tx,
      toWrite.entityFormerSlug,
    );
  }
  let notices: string[] = [];
  if (toWrite.knowledgeGrant) {
    const returning = await grantsOfDeleted(tx, entry, toWrite, unshared);
    toWrite.knowledgeGrant = returning.kept;
    notices = returning.notices;
  }
  await assertDependencies(tx, toWrite, snapshot.labels);
  await assertNoCycles(tx, toWrite, snapshot.pointers);
  await assertNamesAvailable(tx, toWrite);
  await insertRows(tx, projectId, toWrite);

  // A pointer is put back only where the field still holds what the delete
  // left in it, so rows deleted since, or given another value by the author,
  // stay as they are. Rows that record a detached event are relinked by
  // their detached-event marker below instead.
  for (const pointer of snapshot.pointers) {
    if (EVENT_LINK_SCOPE[pointer.table]) continue;
    const keyField = singleKey(pointer.table);
    await db(tx, pointer.table).updateMany({
      where: {
        ...pointer.when,
        [keyField]: { in: pointer.keys },
        [pointer.field]: pointer.expect,
      },
      data: { [pointer.field]: pointer.value },
    });
  }
  if (snapshot.model === "TimelineEvent") {
    await relinkDetached(tx, projectId, snapshot.targetId);
  }
  return notices;
}

/**
 * Links every status change, other-name bound, relationship bound, and grant
 * of the project that is still marked as detached from this event back to it,
 * and clears the marker. This covers rows the event's delete detached and rows that were
 * restored detached later (an entity deleted before the event, then
 * restored), which the delete's pointers can't name. Rows the author moved
 * or linked elsewhere have no marker and stay as they are.
 */
async function relinkDetached(
  tx: Tx,
  projectId: string,
  eventId: string,
): Promise<void> {
  for (const [table, links] of Object.entries(EVENT_LINKS)) {
    for (const link of links ?? []) {
      if (!link.detached) continue;
      const scope = EVENT_LINK_SCOPE[table as Table];
      if (!scope) {
        throw new Error(`No project scope for ${table}'s event links`);
      }
      await db(tx, table as Table).updateMany({
        where: {
          ...scope(projectId),
          [link.field]: null,
          [link.detached]: eventId,
        },
        data: { [link.field]: eventId, [link.detached]: null },
      });
    }
  }
}

/**
 * A map's earlier pins and routes, with the layer each is on now where the
 * history entry doesn't say which it was on. A release older than 0.16.0
 * records no layers, and its undo must not move something from a secret layer
 * to the base layer, which everyone sees.
 */
async function withLayersKept(
  tx: Tx,
  mapId: string,
  rows: TableRows,
): Promise<TableRows> {
  const out: TableRows = { ...rows };
  for (const table of LAYERED_TABLES) {
    if (!rows[table]?.some((row) => row.layerId === undefined)) continue;
    const keyOf = (row: Row) => JSON.stringify(keyWhere(table, row));
    const now = new Map(
      (await rowsWhere(tx, table, { mapId })).map((row) => [
        keyOf(row),
        row.layerId,
      ]),
    );
    out[table] = rows[table].map((row) =>
      row.layerId === undefined
        ? { ...row, layerId: now.get(keyOf(row)) ?? null }
        : row,
    );
  }
  return out;
}

/**
 * Owned sets whose rows other rows refer to with ON DELETE CASCADE: a map's
 * routes end at its pins, and a quest's paths and card appearances belong to
 * its cards. Reversing an UPDATE keeps the rows of these sets that the
 * earlier state also has and writes them back in place, because deleting and
 * re-inserting them would delete their dependents too, such as the routes of
 * a map when only a pin was moved. A conversation's lines refer to each other
 * the same way, and who a secret section was granted to refers to it. Deleting
 * a map's layer takes what is on it off the layer, and deleting a region
 * deletes its shapes.
 */
const RESTORED_IN_PLACE = new Set<Table>([
  "mapLayer",
  "mapRegion",
  "mapPlacement",
  "questNode",
  "conversationLine",
  "textSection",
]);

/**
 * Reverses an UPDATE: writes the earlier rows back over the current ones. The
 * things in `unshared` (see planUnsharing) lose their grants.
 */
export async function restoreUpdated(
  tx: Tx,
  entry: LedgerPlace,
  snapshot: RecordSnapshot,
  unshared: ReadonlySet<string>,
): Promise<void> {
  const { projectId } = entry;
  const main = MAIN_TABLE[snapshot.model];
  const sets = ownedSets(snapshot.model, snapshot.targetId);
  const toWrite = await rowsToRestore(
    tx,
    projectId,
    snapshot.model === "Map"
      ? await withLayersKept(tx, snapshot.targetId, snapshot.rows)
      : snapshot.rows,
  );
  const about = grantsAbout(snapshot.model, snapshot.targetId);
  if (about && unshared.size) {
    const taken = (await rowsWhere(tx, "knowledgeGrant", about)).filter(
      (grant) => unshared.has(grantKey(grant)),
    );
    await tx.knowledgeGrant.deleteMany({
      where: { id: { in: taken.map((grant) => String(grant.id)) } },
    });
  }
  const keptGrants = toWrite.knowledgeGrant
    ? []
    : await grantsToKeep(tx, snapshot, toWrite);
  if (toWrite.knowledgeGrant) {
    toWrite.knowledgeGrant = (
      await restorableGrants(tx, toWrite, entry.createdAt)
    ).filter((grant) => !unshared.has(grantKey(grant)));
  }

  await assertDependencies(tx, toWrite, snapshot.labels);
  await assertNoCycles(tx, toWrite, []);
  await assertNamesAvailable(tx, toWrite);
  const { model, targetId } = snapshot;
  const sectionRecord = isSectionModel(model)
    ? { projectId, model, recordId: targetId }
    : null;
  const returning =
    sectionRecord && toWrite.textSection
      ? await rememberSections(tx, sectionRecord, toWrite.textSection)
      : [];

  // Cleared before any row is written, so a card the earlier state lacks can
  // be deleted while no path leads to it.
  for (const table of INSERT_ORDER) {
    const scope = sets[table];
    const rows = toWrite[table];
    if (!scope || !rows || RESTORED_IN_PLACE.has(table)) continue;
    const added = snapshot.addedKeys?.[table];
    await db(tx, table).deleteMany({
      where: added
        ? { AND: [scope, anyOf(table, [...added, ...rows])] }
        : scope,
    });
  }

  for (const table of INSERT_ORDER) {
    const rows = toWrite[table];
    if (!rows) continue;

    const scope = sets[table];
    if (scope && !RESTORED_IN_PLACE.has(table)) {
      await insertRows(tx, projectId, { [table]: rows });
      continue;
    }
    if (scope) {
      await restoreInPlace(tx, projectId, table, scope, {
        rows,
        addedKeys: snapshot.addedKeys?.[table],
      });
      continue;
    }

    for (const row of rows) {
      const where = keyWhere(table, row);
      const data = updateData(table, row);
      let updated: { count: number };
      try {
        updated = await db(tx, table).updateMany({ where, data });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === "P2002"
        ) {
          throw new ConflictException(
            `This change can't be undone: another ${NOUN[table][0]} now uses the same name or slug. Rename it first.`,
          );
        }
        throw err;
      }
      if (updated.count === 0) {
        if (table === main) {
          const nouns = await nounsFor(tx, snapshot);
          throw new ConflictException(
            `This change can't be undone: the ${nouns[main][0]} no longer exists.`,
          );
        }
        await insertRows(tx, projectId, { [table]: [row] });
      }
    }
  }
  await insertRows(tx, projectId, {
    knowledgeGrant: await stillAbout(tx, keptGrants),
  });
  if (sectionRecord) await reportWithoutReaders(tx, sectionRecord, returning);
}

/**
 * Remembers that the secret sections an undo is about to delete had readers,
 * so that authors are told when one comes back without them. Returns the ids
 * of removed sections that the undo brings back.
 */
async function rememberSections(
  tx: Tx,
  record: SectionRecord,
  rows: Row[],
): Promise<string[]> {
  const kept = rows.map((row) => String(row.id));
  await rememberReaders(
    tx,
    record,
    await tx.textSection.findMany({
      where: {
        [SECTION_SOURCE[record.model]]: record.recordId,
        id: { notIn: kept },
      },
      select: { id: true, body: true },
    }),
    false,
  );
  return removedBefore(tx, record, kept);
}

/**
 * The grants about an entity's other names and status changes, when an undo
 * is about to write those rows again without changing who knows them:
 * deleting a row to insert it again deletes its grants too.
 */
async function grantsToKeep(
  tx: Tx,
  snapshot: RecordSnapshot,
  toWrite: TableRows,
): Promise<Row[]> {
  if (snapshot.model !== "Entity") return [];
  const entityId = snapshot.targetId;
  const rewritten = [
    ...(toWrite.entityName ? [{ entityName: { entityId } }] : []),
    ...(toWrite.entityStatus ? [{ entityStatus: { entityId } }] : []),
  ];
  return rewritten.length
    ? rowsWhere(tx, "knowledgeGrant", { OR: rewritten })
    : [];
}

/** The grants whose other name or status change exists. */
async function stillAbout(tx: Tx, grants: Row[]): Promise<Row[]> {
  if (!grants.length) return [];
  const idsOf = (column: string) => ({
    where: {
      id: { in: grants.flatMap((r) => (r[column] ? [String(r[column])] : [])) },
    },
    select: { id: true },
  });
  const present = new Set(
    [
      ...(await tx.entityName.findMany(idsOf("entityNameId"))),
      ...(await tx.entityStatus.findMany(idsOf("entityStatusId"))),
    ].map((row) => row.id),
  );
  return grants.filter((row) =>
    present.has(String(row.entityNameId ?? row.entityStatusId)),
  );
}

/** What an update writes to put a row back: all but its key and timestamps. */
function updateData(table: Table, row: Row): Row {
  const data = writable(table, row);
  for (const field of [...TABLE_KEY[table], "createdAt", "updatedAt"]) {
    delete data[field];
  }
  return data;
}

/** A filter for the rows with these keys; it matches none for no keys. */
function anyOf(table: Table, keys: Row[]): Row {
  const [key, ...others] = TABLE_KEY[table];
  return others.length
    ? { OR: keys.map((row) => keyWhere(table, row)) }
    : { [key!]: { in: keys.map((row) => row[key!]) } };
}

/**
 * Puts an owned set of RESTORED_IN_PLACE back to its earlier rows. The rows
 * that were deleted come back first, because a changed row can refer to one,
 * and the rows the change added go last, because deleting one also deletes
 * the rows that still refer to it. Only the record's own rows are changed: an
 * id that another record has used since is refused by insertRows.
 */
async function restoreInPlace(
  tx: Tx,
  projectId: string,
  table: Table,
  scope: Row,
  { rows, addedKeys }: { rows: Row[]; addedKeys: Row[] | undefined },
): Promise<void> {
  const keyOf = (row: Row) => JSON.stringify(keyWhere(table, row));
  const stored = new Set(
    (
      await db(tx, table).findMany({
        where: { AND: [scope, anyOf(table, rows)] },
        select: Object.fromEntries(TABLE_KEY[table].map((key) => [key, true])),
      })
    ).map(keyOf),
  );
  await insertRows(tx, projectId, {
    [table]: rows.filter((row) => !stored.has(keyOf(row))),
  });
  for (const row of rows.filter((row) => stored.has(keyOf(row)))) {
    await db(tx, table).updateMany({
      where: { AND: [scope, keyWhere(table, row)] },
      data: updateData(table, row),
    });
  }
  await db(tx, table).deleteMany({
    where: {
      AND: [
        scope,
        addedKeys ? anyOf(table, addedKeys) : { NOT: anyOf(table, rows) },
      ],
    },
  });
}

/**
 * The record as it was before an entry that another change is about to
 * extend: what the entry's undo writes back (`replaced`), and for everything
 * the entry left alone, the record as the new change found it (`found`).
 */
export function stateBefore(
  replaced: RecordSnapshot,
  found: RecordSnapshot,
): RecordSnapshot {
  const sets = ownedSets(found.model, found.targetId);
  const rows: TableRows = { ...found.rows };
  for (const [name, list] of Object.entries(replaced.rows)) {
    const table = name as Table;
    const [row] = list ?? [];
    // Restore data leaves out some columns that a change didn't move (see
    // compactForStorage).
    rows[table] =
      table in sets || !row ? list : [{ ...found.rows[table]?.[0], ...row }];
  }
  return {
    ...replaced,
    rows,
    labels: { ...found.labels, ...replaced.labels },
  };
}

/** Whether two history views of a record are the same, however stored. */
export function sameView(a: unknown, b: unknown): boolean {
  // Postgres orders the keys of stored JSON its own way.
  const canonical = (value: unknown) =>
    JSON.stringify(value ?? null, (_key, inner: unknown) =>
      inner && typeof inner === "object" && !Array.isArray(inner)
        ? Object.fromEntries(
            Object.entries(inner).sort(([x], [y]) => (x < y ? -1 : 1)),
          )
        : inner,
    );
  return canonical(a) === canonical(b);
}

/**
 * The secret sections an undo replaced, as restore data for its UNDO entry:
 * the only place their words are kept, for restoring the version that was
 * undone. Null when the undo left them alone or the record is gone.
 */
export function sectionsReplaced(
  before: RecordSnapshot | null,
  after: RecordSnapshot | null,
): RecordSnapshot | null {
  const was = before?.rows.textSection;
  if (!before || !after || !was?.length) return null;
  if (
    canonicalRows({ textSection: was }) ===
    canonicalRows({ textSection: after.rows.textSection ?? [] })
  ) {
    return null;
  }
  return { ...emptyRestore(before), rows: { textSection: was } };
}

/** Rows keyed by id, in a form that compares equal for the same content. */
function canonicalRows(rows: TableRows): string {
  return JSON.stringify(
    Object.entries(rows)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([table, list]) => [
        table,
        [...(list ?? [])]
          .map((r) =>
            Object.fromEntries(
              Object.entries(r).sort(([a], [b]) => a.localeCompare(b)),
            ),
          )
          .sort((a, b) => String(a.id).localeCompare(String(b.id))),
      ]),
  );
}

const OUTLINE_CHANGED =
  "This reorder can't be undone: the order changed after it (items were moved, added, or removed). Undo the later change first.";

/**
 * Reverses a reorder: writes the earlier positions back. Refused unless the
 * current order is exactly the one the reorder produced, so an undo never
 * scrambles changes made since. The caller holds the outline's lock, which
 * every write of these ordering columns takes.
 */
export async function restoreOutline(
  tx: Tx,
  ref: RecordRef,
  snapshot: RecordSnapshot,
): Promise<void> {
  const current = await outlineRows(tx, ref);
  if (!current) {
    throw new ConflictException(
      `This change can't be undone: the ${NOUN[MAIN_TABLE[ref.model]][0]} no longer exists.`,
    );
  }
  if (
    !snapshot.expectedRows ||
    canonicalRows(current) !== canonicalRows(snapshot.expectedRows)
  ) {
    throw new ConflictException(OUTLINE_CHANGED);
  }
  for (const [table, rows] of eachTable(snapshot.rows)) {
    for (const row of rows) {
      const { id, ...data } = row;
      const updated = await db(tx, table).updateMany({ where: { id }, data });
      if (updated.count !== 1) throw new ConflictException(OUTLINE_CHANGED);
    }
  }
}

/**
 * Reverses a CREATE by deleting the record. Refused while other records
 * depend on it, since the delete would silently take their rows with it.
 */
export async function deleteCreated(
  tx: Tx,
  current: RecordSnapshot | null,
): Promise<void> {
  if (!current) {
    throw new ConflictException(
      "This change can't be undone: the record no longer exists.",
    );
  }
  const main = MAIN_TABLE[current.model];

  const nouns = await nounsFor(tx, current);
  const blockers: string[] = [];
  for (const [table, rows] of eachTable(current.cascade)) {
    // Old addresses only lead to the record; they go with it.
    if (table === "entityFormerSlug") continue;
    blockers.push(countPhrase(nouns, table, rows.length));
  }
  for (const pointer of current.pointers) {
    if (pointer.field === PLAYERS_NOW_LINK.field) {
      blockers.push("the players' present");
      continue;
    }
    blockers.push(
      `${countPhrase(nouns, pointer.table, pointer.keys.length)} that ${pointer.keys.length === 1 ? "refers" : "refer"} to it`,
    );
  }
  if (blockers.length) {
    throw new ConflictException(
      `This change can't be undone: the ${nouns[main][0]} is now used by ${listPhrase(blockers)}. Remove those first.`,
    );
  }

  await db(tx, main).deleteMany({
    where: keyWhere(main, mainRowOf(current)),
  });
}

// ── Storage ───────────────────────────────────────────────────────────────

/**
 * Restore data as stored on a ledger entry. Fields of single rows whose value
 * already appears unchanged in the entry's beforeData view are left out and
 * listed in fromView, so long text is stored once rather than twice.
 */
export interface StoredRestore extends RecordSnapshot {
  fromView?: Partial<Record<Table, string[]>>;
  /**
   * Of a change to the world's calendar: the dates it changed for good. Older
   * releases ignore them.
   */
  calendarDates?: RewrittenDate[];
  /**
   * What a delete took from quests and conversations. Kept apart from
   * `cascade` and `pointers` because 0.13, which can run on this database
   * after a rollback, has no such tables: it ignores this and restores the
   * rest, where one unknown table would fail its whole undo.
   */
  questLinks?: Pick<RecordSnapshot, "cascade" | "pointers">;
  /**
   * Grants, and links to the players' present, kept apart for the same
   * reason: 0.14 has neither, and restores the rest without them.
   */
  knowledge?: Pick<RecordSnapshot, "rows" | "cascade" | "pointers">;
  /**
   * A map's layers and regions, links from regions and their shapes, and
   * which layer pins and routes were on, kept apart for the same reason: 0.15
   * has no layers, and restores the pins and routes without them. Present
   * whenever the snapshot holds pins or routes, so an entry without it was
   * recorded by 0.15.
   */
  mapLayers?: Pick<RecordSnapshot, "rows" | "pointers"> & {
    /** The key and layerId of each pin and route that was on a layer. */
    onLayers: TableRows;
  };
  /** Only of an undo or a restore; see withUnshared. */
  unshared?: string[];
}

/** Tables of 0.15 whose rows name the layer they are on. */
const LAYERED_TABLES = ["mapPlacement", "mapRoute"] as const;

/** Moves what 0.15 can't read out of `rows`, `cascade`, and `pointers`. */
function separateMapLayers(snapshot: StoredRestore): StoredRestore {
  const { mapLayer, mapRegion, mapRegionShape, ...rows } = snapshot.rows;
  const isRegion = (pointer: PointerRestore) =>
    pointer.table === "mapRegion" || pointer.table === "mapRegionShape";
  const pointers = snapshot.pointers.filter(isRegion);
  const onLayers: TableRows = {};
  const withoutLayers = (group: TableRows): TableRows => {
    const out = { ...group };
    for (const table of LAYERED_TABLES) {
      const list = group[table];
      if (!list) continue;
      onLayers[table] = [
        ...(onLayers[table] ?? []),
        ...list
          .filter((row) => row.layerId != null)
          .map((row) => ({ ...keyWhere(table, row), layerId: row.layerId })),
      ];
      out[table] = list.map(({ layerId: _, ...row }) => row);
    }
    return out;
  };
  const separated = {
    rows: withoutLayers(rows),
    cascade: withoutLayers(snapshot.cascade),
  };
  if (
    !mapLayer &&
    !mapRegion &&
    !mapRegionShape &&
    !pointers.length &&
    !Object.keys(onLayers).length
  ) {
    return snapshot;
  }
  return {
    ...snapshot,
    ...separated,
    pointers: snapshot.pointers.filter((pointer) => !isRegion(pointer)),
    mapLayers: {
      rows: {
        ...(mapLayer && { mapLayer }),
        ...(mapRegion && { mapRegion }),
        ...(mapRegionShape && { mapRegionShape }),
      },
      pointers,
      onLayers,
    },
  };
}

/** Puts back the layers that separateMapLayers took off pins and routes. */
function onTheirLayers(group: TableRows, onLayers: TableRows): TableRows {
  const out = { ...group };
  for (const table of LAYERED_TABLES) {
    if (!group[table]) continue;
    const keyOf = (row: Row) => JSON.stringify(keyWhere(table, row));
    const layers = new Map(
      (onLayers[table] ?? []).map((row) => [keyOf(row), row.layerId]),
    );
    out[table] = group[table].map((row) => ({
      ...row,
      layerId: layers.get(keyOf(row)) ?? null,
    }));
  }
  return out;
}

/** Moves what 0.14 can't read out of `rows`, `cascade`, and `pointers`. */
function separateKnowledge(
  snapshot: StoredRestore,
  { isUpdate }: { isUpdate: boolean },
): StoredRestore {
  const { knowledgeGrant, ...rows } = snapshot.rows;
  const { knowledgeGrant: others, ...cascade } = snapshot.cascade;
  const isKnowledge = (pointer: PointerRestore) =>
    pointer.table === "knowledgeGrant" ||
    pointer.field === PLAYERS_NOW_LINK.field;
  const pointers = snapshot.pointers.filter(isKnowledge);
  // An update's empty list says that its undo removes the grants it added.
  const own = isUpdate || knowledgeGrant?.length ? knowledgeGrant : undefined;
  if (!own && !others?.length && !pointers.length) {
    return { ...snapshot, rows, cascade };
  }
  return {
    ...snapshot,
    rows,
    cascade,
    pointers: snapshot.pointers.filter((pointer) => !isKnowledge(pointer)),
    knowledge: {
      rows: own ? { knowledgeGrant: own } : {},
      cascade: others?.length ? { knowledgeGrant: others } : {},
      pointers,
    },
  };
}

/**
 * Leaves the players' present out of a world's earlier settings where the
 * change didn't move it, because 0.14 can't write a row that names it.
 */
function withoutUnmovedPlayersNow(
  snapshot: RecordSnapshot,
  after: RecordSnapshot | null,
): RecordSnapshot {
  const world = snapshot.rows.project?.[0];
  const now = after?.rows.project?.[0];
  if (snapshot.model !== "Project" || !world || !now) return snapshot;
  const { field, date, dateValue, dateWritten } = PLAYERS_NOW_LINK;
  const columns = ["playersNowSet", field, date, dateValue, dateWritten];
  const moved = columns.some(
    (column) => (world[column] ?? null) !== (now[column] ?? null),
  );
  if (moved) return snapshot;
  const row = Object.fromEntries(
    Object.entries(world).filter(([column]) => !columns.includes(column)),
  );
  return { ...snapshot, rows: { ...snapshot.rows, project: [row] } };
}

const QUEST_TABLES: ReadonlySet<Table> = new Set([
  "conversation",
  "conversationLine",
  "quest",
  "questNode",
  "questNodeCharacter",
  "questPath",
]);

/** Moves what 0.13 can't read out of `cascade` and `pointers`. */
function separateQuestLinks(snapshot: RecordSnapshot): StoredRestore {
  const tables = Object.entries(snapshot.cascade) as [Table, Row[]][];
  const cascade = (ofQuests: boolean): TableRows =>
    Object.fromEntries(
      tables.filter(
        ([table, rows]) =>
          QUEST_TABLES.has(table) === ofQuests && (!ofQuests || rows.length),
      ),
    );
  const pointers = (ofQuests: boolean) =>
    snapshot.pointers.filter(
      ({ table }) => QUEST_TABLES.has(table) === ofQuests,
    );
  const questLinks = { cascade: cascade(true), pointers: pointers(true) };
  const hasQuestLinks =
    Object.keys(questLinks.cascade).length + questLinks.pointers.length > 0;
  return {
    ...snapshot,
    cascade: cascade(false),
    pointers: pointers(false),
    ...(hasQuestLinks && { questLinks }),
  };
}

/**
 * Leaves out a work's format where an undo doesn't need it, because 0.13 has
 * no such column and can't write a row that names it: an update that kept the
 * format, and the deletion of a work with the default format, which the
 * database fills in. Undoing any other change to a work needs 0.14.
 */
function withoutUnneededFormat(
  snapshot: RecordSnapshot,
  after: RecordSnapshot | null,
): RecordSnapshot {
  const work = snapshot.rows.work?.[0];
  if (snapshot.model !== "Work" || !work) return snapshot;
  const format = after ? after.rows.work?.[0]?.format : DEFAULT_WORK_FORMAT;
  if (work.format !== format) return snapshot;
  const { format: _, ...row } = work;
  return { ...snapshot, rows: { ...snapshot.rows, work: [row] } };
}

/** What plotlines and plot points copy from a structure. */
const STRUCTURE_COLUMNS: Partial<Record<Table, string[]>> = {
  plotline: ["structureName"],
  plotPoint: ["guidance", "targetPosition"],
};

/**
 * Leaves out what a plotline or plot point has from a structure where an undo
 * doesn't need it, because 0.15 has no such columns and can't write a row that
 * names them: the columns an update kept, and the empty ones of a deleted row.
 */
function withoutUnneededStructure(
  snapshot: RecordSnapshot,
  after: RecordSnapshot | null,
): RecordSnapshot {
  const trimmed = (tables: TableRows): TableRows => {
    const result = { ...tables };
    for (const [name, columns] of Object.entries(STRUCTURE_COLUMNS)) {
      const table = name as Table;
      const now = after?.rows[table]?.[0];
      result[table] = tables[table]?.map((row) =>
        Object.fromEntries(
          Object.entries(row).filter(
            ([column, value]) =>
              !columns.includes(column) || value !== (now?.[column] ?? null),
          ),
        ),
      );
      if (!result[table]) delete result[table];
    }
    return result;
  };
  return {
    ...snapshot,
    rows: trimmed(snapshot.rows),
    cascade: trimmed(snapshot.cascade),
  };
}

/** The default of works.format in schema.prisma. */
const DEFAULT_WORK_FORMAT: WorkFormat = "NOVEL";

/**
 * The earlier state an UPDATE's undo writes back: the record's own rows, and
 * only those owned sets (tags, names, status changes, and so on) the change
 * altered. An undo then restores only what the change changed, so a set it
 * did not touch can't block it, for example a status change whose event was
 * deleted since. Of a quest's cards and paths and a conversation's lines, it
 * is only the rows the change altered (see RecordSnapshot.addedKeys).
 */
export function changedRowsOnly(
  before: RecordSnapshot,
  after: RecordSnapshot | null,
): RecordSnapshot {
  if (!after) return before;
  const sets = ownedSets(before.model, before.targetId);
  const partTables = PART_TABLES[before.model];
  const rows: TableRows = {};
  const addedKeys: TableRows = {};
  for (const [name, list] of Object.entries(before.rows)) {
    const table = name as Table;
    if (partTables?.includes(table)) {
      const { changed, added } = rowDifference(
        table,
        list,
        after.rows[table] ?? [],
      );
      if (changed.length + added.length === 0) continue;
      rows[table] = changed;
      addedKeys[table] = added.map((row) => keyWhere(table, row));
      continue;
    }
    const unchanged =
      table in sets &&
      canonicalRows({ [table]: list }) ===
        canonicalRows({ [table]: after.rows[table] ?? [] });
    if (!unchanged) rows[table] = list;
  }
  return { ...before, rows, ...(partTables && { addedKeys }) };
}

/**
 * Restore data in its stored form; expandStored reverses it. `after` is the
 * record as an update left it, and null for a delete.
 */
export function compactForStorage(
  full: RecordSnapshot,
  view: Row | null,
  after: RecordSnapshot | null,
): StoredRestore {
  // Outline rows are lists of ids and positions; the view holds only names.
  if (!view || isOutlineModel(full.model)) return full;
  const snapshot = separateMapLayers(
    separateKnowledge(
      separateQuestLinks(
        withoutUnneededStructure(
          withoutUnmovedPlayersNow(
            withoutUnneededDates(withoutUnneededFormat(full, after), after),
            after,
          ),
          after,
        ),
      ),
      { isUpdate: after !== null },
    ),
  );
  const sets = ownedSets(snapshot.model, snapshot.targetId);
  const rows: TableRows = {};
  const fromView: Partial<Record<Table, string[]>> = {};

  for (const [name, list] of Object.entries(snapshot.rows)) {
    const table = name as Table;
    if (!list || table in sets || list.length !== 1) {
      rows[table] = list;
      continue;
    }
    const row = { ...list[0] };
    const moved: string[] = [];
    for (const [field, value] of Object.entries(row)) {
      if (TABLE_KEY[table].includes(field) || !(field in view)) continue;
      if (JSON.stringify(view[field]) === JSON.stringify(value)) {
        delete row[field];
        moved.push(field);
      }
    }
    rows[table] = [row];
    if (moved.length) fromView[table] = moved;
  }
  return { ...snapshot, rows, fromView };
}

export function expandStored(
  stored: StoredRestore,
  view: Row | null,
): RecordSnapshot {
  const {
    fromView = {},
    questLinks,
    knowledge,
    mapLayers,
    ...snapshot
  } = stored;
  const layered = (group: TableRows) =>
    mapLayers ? onTheirLayers(group, mapLayers.onLayers) : group;
  const rows: TableRows = {
    ...layered(stored.rows),
    ...knowledge?.rows,
    ...mapLayers?.rows,
  };
  for (const [name, fields] of Object.entries(fromView)) {
    const table = name as Table;
    const row = { ...rows[table]![0] };
    for (const field of fields ?? []) {
      if (!view || !(field in view)) {
        throw new Error(`Ledger entry is missing "${field}" in its beforeData`);
      }
      row[field] = view[field];
    }
    rows[table] = [row];
  }
  return {
    ...snapshot,
    rows,
    ...((questLinks || knowledge || mapLayers) && {
      cascade: {
        ...layered(snapshot.cascade),
        ...questLinks?.cascade,
        ...knowledge?.cascade,
      },
      pointers: [
        ...snapshot.pointers,
        ...(questLinks?.pointers ?? []),
        ...(knowledge?.pointers ?? []),
        ...(mapLayers?.pointers ?? []),
      ],
    }),
  };
}
