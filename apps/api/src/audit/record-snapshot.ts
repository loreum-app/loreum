import { ConflictException } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";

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
  | "TimelineEvent"
  | "Era"
  | "Plotline"
  | "PlotPoint"
  | "Work"
  | "Chapter"
  | "Scene"
  | "ItemType"
  | "Tag"
  | "StyleGuide"
  | "EntityFieldSchema"
  | "Project";

export type Table =
  | "project"
  | "styleGuide"
  | "entityFieldSchema"
  | "tag"
  | "itemType"
  | "map"
  | "era"
  | "entity"
  | "character"
  | "location"
  | "organization"
  | "item"
  | "image"
  | "entityImage"
  | "orgMember"
  | "relationship"
  | "entityTag"
  | "timelineEvent"
  | "timelineEventEntity"
  | "loreArticle"
  | "loreArticleEntity"
  | "loreArticleTag"
  | "plotline"
  | "work"
  | "chapter"
  | "scene"
  | "sceneCharacter"
  | "plotPoint"
  | "plotPointEntity";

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
}

export interface RecordSnapshot {
  model: LedgerModel;
  targetId: string;
  rows: TableRows;
  cascade: TableRows;
  pointers: PointerRestore[];
  /** Display names of records referenced by the rows, keyed by id. */
  labels: Record<string, string>;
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
  "tag",
  "itemType",
  "era",
  "entity",
  "character",
  "location",
  "organization",
  "item",
  "orgMember",
  "relationship",
  "entityTag",
  "entityImage",
  "timelineEvent",
  "timelineEventEntity",
  "loreArticle",
  "loreArticleEntity",
  "loreArticleTag",
  "plotline",
  "work",
  "chapter",
  "scene",
  "sceneCharacter",
  "plotPoint",
  "plotPointEntity",
];

const TABLE_KEY: Record<Table, string[]> = {
  project: ["id"],
  styleGuide: ["projectId"],
  entityFieldSchema: ["projectId", "entityType"],
  tag: ["id"],
  itemType: ["id"],
  map: ["id"],
  era: ["id"],
  entity: ["id"],
  character: ["entityId"],
  location: ["entityId"],
  organization: ["entityId"],
  item: ["entityId"],
  image: ["id"],
  entityImage: ["entityId", "imageId"],
  orgMember: ["characterId", "organizationId"],
  relationship: ["id"],
  entityTag: ["entityId", "tagId"],
  timelineEvent: ["id"],
  timelineEventEntity: ["timelineEventId", "entityId"],
  loreArticle: ["id"],
  loreArticleEntity: ["loreArticleId", "entityId"],
  loreArticleTag: ["loreArticleId", "tagId"],
  plotline: ["id"],
  work: ["id"],
  chapter: ["id"],
  scene: ["id"],
  sceneCharacter: ["sceneId", "entityId"],
  plotPoint: ["id"],
  plotPointEntity: ["plotPointId", "entityId"],
};

/** [column, referenced table, referenced key column] for every foreign key. */
const FOREIGN_KEYS: Partial<Record<Table, [string, Table, string][]>> = {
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
  orgMember: [
    ["characterId", "character", "entityId"],
    ["organizationId", "organization", "entityId"],
  ],
  relationship: [
    ["sourceEntityId", "entity", "id"],
    ["targetEntityId", "entity", "id"],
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
  timelineEvent: [["eraId", "era", "id"]],
  timelineEventEntity: [
    ["timelineEventId", "timelineEvent", "id"],
    ["entityId", "entity", "id"],
  ],
  loreArticle: [["parentArticleId", "loreArticle", "id"]],
  loreArticleEntity: [
    ["loreArticleId", "loreArticle", "id"],
    ["entityId", "entity", "id"],
  ],
  loreArticleTag: [
    ["loreArticleId", "loreArticle", "id"],
    ["tagId", "tag", "id"],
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
};

// Nullable Json columns must be written as DbNull, not null.
const NULLABLE_JSON: Partial<Record<Table, string[]>> = {
  relationship: ["metadata"],
};

const NOUN: Record<Table, [string, string]> = {
  project: ["project", "projects"],
  styleGuide: ["style guide", "style guides"],
  entityFieldSchema: ["field schema", "field schemas"],
  tag: ["tag", "tags"],
  itemType: ["entity type", "entity types"],
  map: ["map", "maps"],
  era: ["era", "eras"],
  entity: ["entity", "entities"],
  character: ["character", "characters"],
  location: ["location", "locations"],
  organization: ["organization", "organizations"],
  item: ["item", "items"],
  image: ["uploaded image", "uploaded images"],
  entityImage: ["gallery image", "gallery images"],
  orgMember: ["organization membership", "organization memberships"],
  relationship: ["relationship", "relationships"],
  entityTag: ["tag link", "tag links"],
  timelineEvent: ["timeline event", "timeline events"],
  timelineEventEntity: ["timeline event link", "timeline event links"],
  loreArticle: ["lore article", "lore articles"],
  loreArticleEntity: ["lore article link", "lore article links"],
  loreArticleTag: ["lore tag link", "lore tag links"],
  plotline: ["plotline", "plotlines"],
  work: ["work", "works"],
  chapter: ["chapter", "chapters"],
  scene: ["scene", "scenes"],
  sceneCharacter: ["scene appearance", "scene appearances"],
  plotPoint: ["plot point", "plot points"],
  plotPointEntity: ["plot point link", "plot point links"],
};

const MAIN_TABLE: Record<LedgerModel, Table> = {
  Entity: "entity",
  Relationship: "relationship",
  LoreArticle: "loreArticle",
  TimelineEvent: "timelineEvent",
  Era: "era",
  Plotline: "plotline",
  PlotPoint: "plotPoint",
  Work: "work",
  Chapter: "chapter",
  Scene: "scene",
  ItemType: "itemType",
  Tag: "tag",
  StyleGuide: "styleGuide",
  EntityFieldSchema: "entityFieldSchema",
  Project: "project",
};

/** Join rows a record owns: an UPDATE reversal replaces the whole set. */
function ownedSets(
  model: LedgerModel,
  targetId: string,
): Partial<Record<Table, Row>> {
  switch (model) {
    case "Entity":
      return {
        entityTag: { entityId: targetId },
        entityImage: { entityId: targetId },
        orgMember: { organizationId: targetId },
      };
    case "LoreArticle":
      return {
        loreArticleEntity: { loreArticleId: targetId },
        loreArticleTag: { loreArticleId: targetId },
      };
    case "TimelineEvent":
      return { timelineEventEntity: { timelineEventId: targetId } };
    case "PlotPoint":
      return { plotPointEntity: { plotPointId: targetId } };
    case "Scene":
      return { sceneCharacter: { sceneId: targetId } };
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
  return plain(await db(tx, table).findMany({ where }));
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

function keyWhere(table: Table, row: Row): Row {
  return Object.fromEntries(TABLE_KEY[table].map((k) => [k, row[k]]));
}

function writable(table: Table, row: Row): Row {
  const data: Row = { ...row };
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

// ── Capture, one function per model ───────────────────────────────────────

type Captured = Omit<RecordSnapshot, "labels" | "model" | "targetId">;
type Dependents = Pick<Captured, "cascade" | "pointers">;

const EXTENSION_TABLE: Record<string, Table> = {
  CHARACTER: "character",
  LOCATION: "location",
  ORGANIZATION: "organization",
  ITEM: "item",
};

/** The record's own rows: main row, 1:1 extension and the links it owns. */
async function captureOwnRows(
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
      };
      const extension = EXTENSION_TABLE[String(entity.type)];
      if (extension) {
        rows[extension] = await rowsWhere(tx, extension, { entityId: id });
      }
      if (entity.type === "ORGANIZATION") {
        rows.orgMember = await rowsWhere(tx, "orgMember", {
          organizationId: id,
        });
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
      }));
    case "TimelineEvent":
      return single("timelineEvent", { id }, async () => ({
        timelineEventEntity: await rowsWhere(tx, "timelineEventEntity", {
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
    case "Work":
      return single("work", { id });
    case "Chapter":
      return single("chapter", { id });
    case "Scene":
      return single("scene", { id }, async () => ({
        sceneCharacter: await rowsWhere(tx, "sceneCharacter", { sceneId: id }),
      }));
    case "ItemType":
      return single("itemType", { id });
    case "Tag":
      return single("tag", { id });
    case "StyleGuide":
      return single("styleGuide", { projectId: id });
    case "EntityFieldSchema":
      return single("entityFieldSchema", {
        projectId: ref.projectId,
        entityType: id,
      });
    case "Project": {
      const rows = await single("project", { id });
      // The graph layout is unlogged view state; restoring an old project row
      // must not move the user's nodes back.
      if (rows) delete rows.project?.[0]?.graphLayout;
      return rows;
    }
  }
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
    },
    pointers,
  };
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
      };
      if (type === "CHARACTER") {
        cascade.orgMember = await rowsWhere(tx, "orgMember", {
          characterId: id,
        });
      }
      return {
        cascade,
        pointers: [
          ...(await pointersTo(tx, "scene", "locationId", id)),
          ...(await pointersTo(tx, "plotPoint", "locationId", id)),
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
    case "TimelineEvent":
      return {
        cascade: {},
        pointers: [
          ...(await pointersTo(tx, "scene", "timelineEventId", id)),
          ...(await pointersTo(tx, "plotPoint", "timelineEventId", id)),
        ],
      };
    case "Era":
      return {
        cascade: {},
        pointers: await pointersTo(tx, "timelineEvent", "eraId", id),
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
        pointers: parts.pointers,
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
        pointers: parts.pointers,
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
 * rewrite each other's references queue instead of deadlocking.
 */
export async function lockRenames(tx: Tx, projectId: string): Promise<void> {
  const key = `rename:${projectId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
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
  era: ["era", "name"],
  timelineEvent: ["timelineEvent", "name"],
  loreArticle: ["loreArticle", "title"],
  plotline: ["plotline", "name"],
  work: ["work", "title"],
  chapter: ["chapter", "title"],
  scene: ["scene", "title"],
  plotPoint: ["plotPoint", "title"],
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
  return labels;
}

export async function captureRecord(
  tx: Tx,
  ref: RecordRef,
  options: { dependents: boolean },
): Promise<RecordSnapshot | null> {
  const rows = await captureOwnRows(tx, ref);
  if (!rows) return null;
  const captured: Captured = options.dependents
    ? { rows, ...(await captureDependents(tx, ref, rows)) }
    : { rows, cascade: {}, pointers: [] };
  return {
    model: ref.model,
    targetId: ref.targetId,
    ...captured,
    labels: await collectLabels(tx, captured),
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
    case "orgMember":
      return ["members", withRole(labelOf(snapshot, row.characterId))];
    case "loreArticleEntity":
      return ["entities", labelOf(snapshot, row.entityId)];
    case "timelineEventEntity":
    case "plotPointEntity":
      return ["entities", withRole(labelOf(snapshot, row.entityId))];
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
 * One gallery entry for the history view, e.g. `2. Clone Wars (profile)`.
 * The position leads so the sorted list keeps gallery order and a reorder
 * shows as a change.
 */
function galleryEntryView(row: Row): string {
  if (row.position === undefined) return "";
  const name = row.label ? String(row.label) : "Untitled image";
  const caption = row.caption ? `: ${String(row.caption)}` : "";
  const profile = row.isProfile ? " (profile)" : "";
  return `${Number(row.position) + 1}. ${name}${caption}${profile}`;
}

/**
 * A flat, human-readable view of a snapshot for the history UI: the record's
 * own fields, its extension fields, referenced records by name, and its owned
 * links as name lists.
 */
export function viewOf(snapshot: RecordSnapshot | null): Row | null {
  if (!snapshot) return null;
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
      if (key && !lists.has(key)) lists.set(key, []);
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

  for (const [key, values] of lists) view[key] = [...values].sort();
  return view;
}

// ── Reversal ──────────────────────────────────────────────────────────────

function countPhrase(table: Table, count: number): string {
  return `${count} ${NOUN[table][count === 1 ? 0 : 1]}`;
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
 * Entity names are unique per type (and per custom type for items), ignoring
 * case, so a list never shows two entries a person cannot tell apart.
 */
async function assertNamesAvailable(tx: Tx, toWrite: TableRows): Promise<void> {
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

async function insertRows(tx: Tx, rows: TableRows): Promise<void> {
  for (const table of INSERT_ORDER) {
    const list = rows[table];
    if (!list?.length) continue;
    try {
      await db(tx, table).createMany({
        data: list.map((r) => writable(table, r)),
      });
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
  }
}

function mergeRows(...groups: TableRows[]): TableRows {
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

/** Reverses a DELETE: re-inserts the record and everything the delete removed. */
export async function restoreDeleted(
  tx: Tx,
  snapshot: RecordSnapshot,
): Promise<void> {
  const main = MAIN_TABLE[snapshot.model];
  const mainRow = mainRowOf(snapshot);
  const existing = await db(tx, main).findMany({
    where: keyWhere(main, mainRow),
  });
  if (existing.length) {
    throw new ConflictException(
      `This change can't be undone: the ${NOUN[main][0]} already exists again.`,
    );
  }

  const toWrite = mergeRows(snapshot.rows, snapshot.cascade);
  await assertDependencies(tx, toWrite, snapshot.labels);
  await assertNoCycles(tx, toWrite, snapshot.pointers);
  await assertNamesAvailable(tx, toWrite);
  await insertRows(tx, toWrite);

  for (const pointer of snapshot.pointers) {
    const keyField = singleKey(pointer.table);
    await db(tx, pointer.table).updateMany({
      where: {
        [keyField]: { in: pointer.keys },
        [pointer.field]: pointer.expect,
      },
      data: { [pointer.field]: pointer.value },
    });
  }
}

/** Reverses an UPDATE: writes the earlier rows back over the current ones. */
export async function restoreUpdated(
  tx: Tx,
  snapshot: RecordSnapshot,
): Promise<void> {
  const main = MAIN_TABLE[snapshot.model];
  const sets = ownedSets(snapshot.model, snapshot.targetId);

  await assertDependencies(tx, snapshot.rows, snapshot.labels);
  await assertNoCycles(tx, snapshot.rows, []);
  await assertNamesAvailable(tx, snapshot.rows);

  for (const table of INSERT_ORDER) {
    const rows = snapshot.rows[table];
    if (!rows) continue;

    const scope = sets[table];
    if (scope) {
      await db(tx, table).deleteMany({ where: scope });
      await insertRows(tx, { [table]: rows });
      continue;
    }

    for (const row of rows) {
      const where = keyWhere(table, row);
      const data = writable(table, row);
      for (const field of [...TABLE_KEY[table], "createdAt", "updatedAt"]) {
        delete data[field];
      }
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
          throw new ConflictException(
            `This change can't be undone: the ${NOUN[main][0]} no longer exists.`,
          );
        }
        await insertRows(tx, { [table]: [row] });
      }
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

  const blockers: string[] = [];
  for (const [table, rows] of eachTable(current.cascade)) {
    blockers.push(countPhrase(table, rows.length));
  }
  for (const pointer of current.pointers) {
    blockers.push(
      `${countPhrase(pointer.table, pointer.keys.length)} that ${pointer.keys.length === 1 ? "refers" : "refer"} to it`,
    );
  }
  if (blockers.length) {
    throw new ConflictException(
      `This change can't be undone: the ${NOUN[main][0]} is now used by ${listPhrase(blockers)}. Remove those first.`,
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
}

export function compactForStorage(
  snapshot: RecordSnapshot,
  view: Row | null,
): StoredRestore {
  if (!view) return snapshot;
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
  if (!stored.fromView) return stored;
  const rows: TableRows = { ...stored.rows };
  for (const [name, fields] of Object.entries(stored.fromView)) {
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
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- fromView is storage-only
  const { fromView, ...snapshot } = stored;
  return { ...snapshot, rows };
}
