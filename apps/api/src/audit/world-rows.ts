import { Prisma } from "../../generated/prisma/client";
import { inBatches } from "../prisma/batches";
import {
  columnOf,
  columnsOf,
  FOREIGN_KEYS,
  INSERT_ORDER,
  insertSnapshotRows,
  keyWhere,
  type LedgerModel,
  ofWorld,
  type RecordRef,
  rowsWhere,
  type Table,
  TABLE_KEY,
  tableSql,
  type Tx,
} from "./record-snapshot";

/*
 * Changing many rows of a world at once, as restoring it to an earlier moment
 * does. An undo writes records one by one and checks each; here every row is
 * known beforehand, and the database checks them together.
 */

export type Row = Record<string, unknown>;

/** A row now and as it will be. Null where there is none. */
export interface RowChange {
  before: Row | null;
  after: Row | null;
}

/** The rows of a table by rowKey. */
export type RowsByKey<T> = Map<string, T>;

/** Changes by table. */
export type WorldChanges = Map<Table, RowsByKey<RowChange>>;

export function grouped<T, K>(
  all: Iterable<T>,
  keyOf: (each: T) => K,
): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const each of all) {
    const key = keyOf(each);
    const group = groups.get(key);
    if (group) group.push(each);
    else groups.set(key, [each]);
  }
  return groups;
}

/** Names a row among those of its table. */
export function rowKey(table: Table, row: Row): string {
  return JSON.stringify(TABLE_KEY[table].map((column) => row[column]));
}

/**
 * The rows of the world with these keys that exist, by rowKey. A client chooses
 * some ids, so another world can have a row under one of them.
 */
export async function storedRows(
  tx: Tx,
  projectId: string,
  table: Table,
  keys: readonly Row[],
): Promise<RowsByKey<Row>> {
  const [first] = TABLE_KEY[table];
  const wanted = new Set(keys.map((key) => rowKey(table, key)));
  const found: RowsByKey<Row> = new Map();
  const values = [...new Set(keys.map((key) => key[first!]))];
  for (const ids of inBatches(values)) {
    for (const row of await rowsWhere(tx, table, {
      ...ofWorld(table, projectId),
      [first!]: { in: ids },
    })) {
      const key = rowKey(table, row);
      if (wanted.has(key)) found.set(key, row);
    }
  }
  return found;
}

/** The tables whose rows name their record in another way; see below. */
type NamedOtherwise =
  | "image"
  | "textSection"
  | "knowledgeGrant"
  | "questNodeCharacter"
  | "storyFactUse";

/** The record that a row of every other table is part of, and the column with its id. */
const RECORD_COLUMN: Partial<Record<Table, [LedgerModel, string]>> &
  Record<Exclude<Table, NamedOtherwise>, [LedgerModel, string]> = {
  project: ["Project", "id"],
  styleGuide: ["StyleGuide", "projectId"],
  entityFieldSchema: ["EntityFieldSchema", "entityType"],
  builtInTypeAppearance: ["BuiltInTypeAppearance", "entityType"],
  tag: ["Tag", "id"],
  itemType: ["ItemType", "id"],
  era: ["Era", "id"],
  entity: ["Entity", "id"],
  character: ["Entity", "entityId"],
  location: ["Entity", "entityId"],
  organization: ["Entity", "entityId"],
  item: ["Entity", "entityId"],
  entityTag: ["Entity", "entityId"],
  entityImage: ["Entity", "entityId"],
  entityName: ["Entity", "entityId"],
  entityStatus: ["Entity", "entityId"],
  entityFormerSlug: ["Entity", "entityId"],
  map: ["Map", "id"],
  mapLayer: ["Map", "mapId"],
  mapRegion: ["Map", "mapId"],
  mapRegionShape: ["Map", "mapId"],
  mapPlacement: ["Map", "mapId"],
  mapRoute: ["Map", "mapId"],
  relationship: ["Relationship", "id"],
  treeLayout: ["TreeLayout", "id"],
  treePlace: ["TreeLayout", "layoutId"],
  treeLevel: ["TreeLayout", "layoutId"],
  timelineEvent: ["TimelineEvent", "id"],
  timelineEventEntity: ["TimelineEvent", "timelineEventId"],
  loreCategory: ["LoreCategory", "id"],
  loreArticle: ["LoreArticle", "id"],
  loreArticleEntity: ["LoreArticle", "loreArticleId"],
  loreArticleTag: ["LoreArticle", "loreArticleId"],
  plotline: ["Plotline", "id"],
  plotStructure: ["PlotStructure", "id"],
  work: ["Work", "id"],
  chapter: ["Chapter", "id"],
  scene: ["Scene", "id"],
  sceneCharacter: ["Scene", "sceneId"],
  sceneSetting: ["Scene", "sceneId"],
  sceneArc: ["Scene", "sceneId"],
  plotPoint: ["PlotPoint", "id"],
  plotPointEntity: ["PlotPoint", "plotPointId"],
  conversation: ["Conversation", "id"],
  conversationLine: ["Conversation", "conversationId"],
  quest: ["Quest", "id"],
  questNode: ["Quest", "questId"],
  questPath: ["Quest", "questId"],
  storyFact: ["StoryFact", "id"],
  scriptTrack: ["ScriptTrack", "id"],
  scriptText: ["ScriptTrack", "trackId"],
};

/** The record that a row of these tables is part of, by its first set column. */
const RECORD_COLUMNS: Partial<Record<Table, [LedgerModel, string][]>> = {
  textSection: [
    ["Entity", "entityId"],
    ["LoreArticle", "loreArticleId"],
    ["TimelineEvent", "timelineEventId"],
  ],
  knowledgeGrant: [
    ["Entity", "entityId"],
    ["LoreArticle", "loreArticleId"],
    ["TimelineEvent", "timelineEventId"],
    ["Era", "eraId"],
    ["Relationship", "relationshipId"],
    ["Quest", "questId"],
  ],
};

/** Rows that belong to a record through a part of it. */
const PART_COLUMNS: Partial<Record<Table, [Table, string][]>> = {
  questNodeCharacter: [["questNode", "nodeId"]],
  storyFactUse: [
    ["questNode", "nodeId"],
    ["questPath", "pathId"],
    ["conversationLine", "lineId"],
  ],
  knowledgeGrant: [
    ["textSection", "sectionId"],
    ["entityName", "entityNameId"],
    ["entityStatus", "entityStatusId"],
  ],
};

export type OwnerRef = Omit<RecordRef, "projectId">;

export function ownerKey({ model, targetId }: OwnerRef): string {
  return `${model}:${targetId}`;
}

/**
 * Finds the record whose history holds each row. `partOf` gives a card, path,
 * line, section, other name, or status change by its table and id.
 */
export function ownerOf(
  table: Table,
  row: Row,
  partOf: (table: Table, id: string) => Row | undefined,
): OwnerRef {
  const direct = RECORD_COLUMN[table];
  if (direct) return { model: direct[0], targetId: String(row[direct[1]]) };
  for (const [model, column] of RECORD_COLUMNS[table] ?? []) {
    if (row[column] != null) return { model, targetId: String(row[column]) };
  }
  for (const [part, column] of PART_COLUMNS[table] ?? []) {
    if (row[column] == null) continue;
    const found = partOf(part, String(row[column]));
    if (found) return ownerOf(part, found, partOf);
  }
  throw new Error(`A row of ${table} is part of no record`);
}

/** The parts by which rows of these tables belong to a record. */
export function partsNamedBy(table: Table, row: Row): [Table, string][] {
  return (PART_COLUMNS[table] ?? []).flatMap(([part, column]) =>
    row[column] == null ? [] : [[part, String(row[column])]],
  );
}

/**
 * What a row of these tables is part of: its record by ownerKey, or a part of
 * one by partKey. Empty when the row lacks the column that says so.
 */
export function holdersOf(table: Table, row: Row): string[] {
  const direct = RECORD_COLUMN[table];
  const records = direct ? [direct] : (RECORD_COLUMNS[table] ?? []);
  return [
    ...records.flatMap(([model, column]) =>
      row[column] == null
        ? []
        : [ownerKey({ model, targetId: String(row[column]) })],
    ),
    ...partsNamedBy(table, row).map(([part, id]) => partKey(part, id)),
  ];
}

export function partKey(part: Table, id: unknown): string {
  return `${part}/${String(id)}`;
}

/** Whether two states of a row say the same, whenever it was last written. */
export function sameRow(a: Row | null, b: Row | null): boolean {
  if (!a || !b) return a === b;
  return changedColumns(a, b).length === 0;
}

/** The columns in which two states of a row differ, except updatedAt. */
export function changedColumns(a: Row, b: Row): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
    (column) =>
      column !== "updatedAt" && canonical(a[column]) !== canonical(b[column]),
  );
}

/** JSON that is equal for equal values, whatever the order of their keys. */
export function canonical(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : inner,
  );
}

/**
 * Columns that must be unique in a world. A value can go from one record to
 * another, so rows that lose theirs give it up before any row gets a new one.
 */
export const UNIQUE_TEXTS: Partial<Record<Table, readonly string[]>> = {
  entity: ["slug"],
  itemType: ["slug"],
  era: ["slug"],
  loreArticle: ["slug"],
  tag: ["name"],
  plotline: ["slug"],
  work: ["slug"],
  map: ["slug"],
  loreCategory: ["name"],
  quest: ["slug"],
  conversation: ["slug"],
  plotStructure: ["name"],
  storyFact: ["nameKey", "exportKey"],
  scriptTrack: ["sourceId"],
};

/** Their places among those of an entity must be unique, and not negative. */
const PLACED: readonly Table[] = ["entityName", "entityStatus"];
/** More than any entity has. */
const OUT_OF_THE_WAY = 1_000_000;

/**
 * Tables with several columns that must be unique together. No other row
 * refers to theirs, so a changed row is deleted and inserted again.
 */
const REPLACED: ReadonlySet<Table> = new Set([
  "entityFormerSlug",
  "entityImage",
  "mapRoute",
]);

/** The most rows, and characters of JSON, that one statement writes. */
const STATEMENT_ROWS = 1_000;
const STATEMENT_CHARACTERS = 8_000_000;

/**
 * Writes the changes. The caller holds the world's lock. A row that stays is
 * updated and never inserted again, because others refer to it, such as the
 * player of a character. Rows that go are deleted last, once nothing that
 * stays refers to them.
 */
export async function writeWorldChanges(
  tx: Tx,
  projectId: string,
  changes: WorldChanges,
): Promise<void> {
  const of = (
    table: Table,
    kind: "insert" | "update" | "delete",
  ): { before: Row; after: Row }[] =>
    [...(changes.get(table)?.values() ?? [])].flatMap(({ before, after }) =>
      (kind === "insert" && !before && after) ||
      (kind === "update" && before && after) ||
      (kind === "delete" && before && !after)
        ? [{ before: before!, after: after! }]
        : [],
    );
  const written = new Date();
  const stamped = (table: Table, row: Row): Row => ({
    ...row,
    ...(columnsOf(table).has("projectId") && { projectId }),
    ...(columnsOf(table).has("updatedAt") && { updatedAt: written }),
  });

  for (const table of REPLACED) {
    await deleteRows(
      tx,
      projectId,
      table,
      [...of(table, "update"), ...of(table, "delete")].map((r) => r.before),
    );
  }
  // A tree has one layout at a time, and the one that returns can have another
  // id. Nothing but its own places and level lines refers to it.
  await deleteRows(
    tx,
    projectId,
    "treeLayout",
    of("treeLayout", "delete").map((r) => r.before),
  );
  for (const [name, columns] of Object.entries(UNIQUE_TEXTS)) {
    const table = name as Table;
    for (const column of columns) {
      const leaving = [
        ...of(table, "update").filter(
          (r) => r.before[column] !== r.after[column],
        ),
        ...of(table, "delete"),
      ].map((r) => r.before.id);
      for (const ids of inBatches(leaving)) {
        await tx.$executeRaw`
          UPDATE ${tableSql(table)}
          SET ${columnOf(table, column)} = 'restoring-' || "id"
          WHERE "id" = ANY(${ids as string[]}::text[])
            ${andOfWorld(table, projectId)}`;
      }
    }
  }
  for (const table of PLACED) {
    const leaving = [
      ...of(table, "update").filter(
        (r) => r.before.position !== r.after.position,
      ),
      ...of(table, "delete"),
    ].map((r) => r.before.id);
    for (const ids of inBatches(leaving)) {
      await tx.$executeRaw`
        UPDATE ${tableSql(table)} SET "position" = "position" + ${OUT_OF_THE_WAY}
        WHERE "id" = ANY(${ids as string[]}::text[])
          ${andOfWorld(table, projectId)}`;
    }
  }
  // A path's ending is unique among those from one card.
  const freed = new Set(
    [
      ...of("questPath", "update").filter(
        (r) =>
          r.before.endingLineId !== r.after.endingLineId ||
          r.before.fromNodeId !== r.after.fromNodeId,
      ),
      ...of("questPath", "delete"),
    ].map((r) => r.before.id),
  );
  for (const ids of inBatches([...freed])) {
    await tx.$executeRaw`
      UPDATE "quest_paths" SET "endingLineId" = NULL
      WHERE "id" = ANY(${ids as string[]}::text[])
        AND "projectId" = ${projectId}`;
  }

  for (const table of INSERT_ORDER) {
    const rows = [
      ...of(table, "insert"),
      ...(REPLACED.has(table) ? of(table, "update") : []),
    ].map((r) => stamped(table, r.after));
    for (const batch of inStatements(insertGroups(table, rows))) {
      await insertSnapshotRows(tx, table, batch);
    }
  }
  for (const table of INSERT_ORDER) {
    if (REPLACED.has(table)) continue;
    await updateChangedRows(
      tx,
      projectId,
      table,
      of(table, "update").map(({ before, after }) => ({
        // Its ending is written again, also when it is the same one.
        before:
          table === "questPath" && freed.has(before.id)
            ? { ...before, endingLineId: null }
            : before,
        after: stamped(table, after),
      })),
    );
  }
  for (const table of [...INSERT_ORDER].reverse()) {
    if (REPLACED.has(table)) continue;
    await deleteRows(
      tx,
      projectId,
      table,
      of(table, "delete").map((r) => r.before),
    );
  }
}

async function updateChangedRows(
  tx: Tx,
  projectId: string,
  table: Table,
  rows: readonly { before: Row; after: Row }[],
): Promise<void> {
  const alike = new Map<string, { columns: string[]; rows: Row[] }>();
  for (const { before, after } of rows) {
    const columns = changedColumns(before, after).filter((column) =>
      columnsOf(table).has(column),
    );
    if (!columns.length) continue;
    if (columnsOf(table).has("updatedAt")) columns.push("updatedAt");
    columns.sort();
    const key = columns.join();
    const group = alike.get(key) ?? { columns, rows: [] };
    group.rows.push(
      Object.fromEntries(
        [...TABLE_KEY[table], ...columns].map((name) => [name, after[name]]),
      ),
    );
    alike.set(key, group);
  }
  for (const { columns, rows: group } of alike.values()) {
    const assignments = Prisma.join(
      columns.map(
        (name) =>
          Prisma.sql`${columnOf(table, name)} = r.${columnOf(table, name)}`,
      ),
    );
    for (const batch of inStatements(group.map((row) => [row]))) {
      await tx.$executeRaw`
        UPDATE ${tableSql(table)} t SET ${assignments}
        FROM json_populate_recordset(
          NULL::${tableSql(table)}, ${JSON.stringify(batch)}::json) r
        WHERE ${sameKey(table)} ${andOfWorld(table, projectId, "t")}`;
    }
  }
}

async function deleteRows(
  tx: Tx,
  projectId: string,
  table: Table,
  rows: readonly Row[],
): Promise<void> {
  for (const batch of inBatches(rows)) {
    const keys = batch.map((row) => keyWhere(table, row));
    await tx.$executeRaw`
      DELETE FROM ${tableSql(table)} t
      USING json_populate_recordset(
        NULL::${tableSql(table)}, ${JSON.stringify(keys)}::json) r
      WHERE ${sameKey(table)} ${andOfWorld(table, projectId, "t")}`;
  }
}

/** Keeps a statement within the world; see storedRows. */
function andOfWorld(table: Table, projectId: string, alias?: "t"): Prisma.Sql {
  if (!columnsOf(table).has("projectId")) return Prisma.empty;
  const column = columnOf(table, "projectId");
  return alias
    ? Prisma.sql`AND t.${column} = ${projectId}`
    : Prisma.sql`AND ${column} = ${projectId}`;
}

function sameKey(table: Table): Prisma.Sql {
  return Prisma.join(
    TABLE_KEY[table].map(
      (name) =>
        Prisma.sql`t.${columnOf(table, name)} = r.${columnOf(table, name)}`,
    ),
    " AND ",
  );
}

/**
 * Rows in groups that one statement must insert, in an order in which each
 * refers only to rows before its own or in its group. A conversation's lines
 * can refer to each other in a circle.
 */
function insertGroups(table: Table, rows: Row[]): Row[][] {
  if (table === "conversationLine") {
    const lines = new Map<unknown, Row[]>();
    for (const row of rows) {
      const own = lines.get(row.conversationId);
      if (own) own.push(row);
      else lines.set(row.conversationId, [row]);
    }
    return [...lines.values()];
  }
  const parent = FOREIGN_KEYS[table]?.find(([, target]) => target === table);
  if (!parent) return rows.map((row) => [row]);
  const [column, , key] = parent;
  const byId = new Map(rows.map((row) => [row[key], row]));
  const placed = new Set<Row>();
  const ordered: Row[][] = [];
  for (const row of rows) {
    // From the row up to its first parent that is placed or stays.
    const chain: Row[] = [];
    let at: Row | undefined = row;
    while (at && !placed.has(at)) {
      placed.add(at);
      chain.push(at);
      at = byId.get(at[column]);
    }
    ordered.push(...chain.reverse().map((each) => [each]));
  }
  return ordered;
}

function* inStatements(groups: readonly Row[][]): Generator<Row[]> {
  let batch: Row[] = [];
  let characters = 0;
  for (const group of groups) {
    const size = JSON.stringify(group).length;
    if (
      batch.length &&
      (batch.length + group.length > STATEMENT_ROWS ||
        characters + size > STATEMENT_CHARACTERS)
    ) {
      yield batch;
      batch = [];
      characters = 0;
    }
    batch.push(...group);
    characters += size;
  }
  if (batch.length) yield batch;
}
