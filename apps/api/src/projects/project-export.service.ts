import { createHash, createHmac, randomUUID, timingSafeEqual } from "crypto";
import { HttpException, HttpStatus, Injectable, Logger } from "@nestjs/common";
import type { Response } from "express";
import type { FullExportAllowance, ManuscriptDownload } from "@loreum/types";
import { Prisma, type LedgerEntry } from "../../generated/prisma/client";
import type {
  LedgerModel,
  PointerRestore,
  Table,
} from "../audit/record-snapshot";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { SharedRedis } from "../redis/shared-redis";
import { originalEtag } from "../images/image-files";
import { ImagesService } from "../images/images.service";
import { VARIANT_CONTENT_TYPE } from "../images/image-variants";
import { ExportStopped, ExportWriter } from "./export/export-writer";
import { attachment } from "./export/file-names";
import { nameWorldFields } from "./export/field-export-names";
import { writeGameData } from "./export/game-data-export";
import {
  markdownRecordCount,
  MAX_MARKDOWN_RECORDS,
  writeMarkdown,
} from "./export/markdown-export";
import { ZipStream } from "./export/zip-stream";
import { readUnsavedTexts } from "./unsaved-texts";
import {
  buildManuscript,
  ManuscriptTooLarge,
} from "./manuscript/build-manuscript";
import {
  loadPictures,
  ManuscriptRefused,
  readManuscript,
  tooLarge,
} from "./manuscript/manuscript-source";
import type { Visibility } from "../world-access/visibility";

export const EXPORT_FORMAT = "loreum-export";
export const EXPORT_VERSION = 1;

/** JSON exports one API process streams at once; more get 503. */
export const MAX_CONCURRENT_EXPORTS = 2;
/**
 * ZIP archives one API process streams at once, apart from the JSON exports,
 * so a slow download never makes a backup fail. Each running export or
 * archive holds one database connection and about a page of rows.
 */
export const MAX_CONCURRENT_ARCHIVES = 2;
// A caller, or a project, has one JSON export and one archive running at a
// time, so one caller cannot take every slot. Each process keeps its own
// running exports, and each running export also holds a Redis lease per
// caller and per project so other processes see it.

// Rows read per query while streaming.
const ROW_BATCH = 500;
/** How long a cursor can be used; an older one needs a full export. */
export const CURSOR_LIFETIME_MS = 7 * 24 * 60 * 60_000;

/** What a cursor carries of its export's snapshot. */
interface CursorPlace {
  xmin: bigint;
  /** When it was taken; null in cursors of releases before 0.21.0. */
  at: Date | null;
}
/** Longer than any transaction runs that writes history. */
const LONGEST_TRANSACTION_MS = 24 * 60 * 60_000;

/**
 * The entries of every transaction that an export's snapshot didn't see, and
 * of a few that it did. Those have ids from its xmin on. In a database that was
 * loaded from a dump since, ids start again, so an id alone would leave out
 * what was written afterwards, or take in all that was written before. The time
 * a transaction began tells them apart, as it does for restoring a world
 * (audit/world-moments.ts).
 */
function writtenSince({ xmin, at }: CursorPlace): Prisma.LedgerEntryWhereInput {
  if (!at) return { xactId: { gte: xmin } };
  return {
    OR: [
      { xactStartedAt: { gte: at } },
      { xactId: { gte: xmin }, xactStartedAt: { gte: dayBefore(at) } },
    ],
  };
}

/** The other entries. */
function writtenBefore({
  xmin,
  at,
}: CursorPlace): Prisma.LedgerEntryWhereInput {
  if (!at) return { OR: [{ xactId: null }, { xactId: { lt: xmin } }] };
  return {
    OR: [
      { xactId: null },
      { xactId: { lt: xmin }, xactStartedAt: { lt: at } },
      { xactStartedAt: { lt: dayBefore(at) } },
    ],
  };
}

const dayBefore = (at: Date) => new Date(at.getTime() - LONGEST_TRANSACTION_MS);

/**
 * A project may have one completed full export (without since) in this
 * interval, and MAX_FULL_EXPORT_STARTS started ones, completed or not.
 */
export const FULL_EXPORT_INTERVAL_MS = 24 * 60 * 60_000;
export const MAX_FULL_EXPORT_STARTS = 3;
/**
 * The archives a project can start in the same interval, completed or not.
 * Each format has its own count, apart from the full export's, so reading a
 * world as files never uses up a backup client's daily export. Game data is
 * exported again after each change a game's designer tries out, and a
 * manuscript for each layout and set of chapters.
 */
export const MAX_ARCHIVE_STARTS = {
  markdown: 10,
  "game-data": 50,
  manuscript: 50,
} as const;
type LimitedDownload = keyof typeof MAX_ARCHIVE_STARTS;
export type ArchiveFormat = Exclude<LimitedDownload, "manuscript">;
const DOWNLOAD_NAMES: Record<LimitedDownload, string> = {
  markdown: "Markdown",
  "game-data": "game data",
  manuscript: "a Word or EPUB file",
};
const MANUSCRIPT_TYPES: Record<ManuscriptDownload["format"], string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  epub: "application/epub+zip",
};
/**
 * How long a manuscript may take to make. Nothing is sent until it is
 * finished, and proxies give up on a silent response after about 100 s.
 */
const MANUSCRIPT_LIMIT_MS = 75_000;
/** The finished file is sent in parts of this size. */
const SEND_BYTES = 256 * 1024;
// Wall-clock limit for a whole export, including time waiting on a slow
// reader; past it the connection is closed and the slot freed.
const EXPORT_TIMEOUT_MS = 10 * 60_000;
// A connection that accepts no bytes for this long is closed.
const EXPORT_IDLE_MS = 60_000;
// Past the time limit and the wait for the last bytes to go out, a running
// export's lease expires, so a process that dies mid-export frees its caller
// and project.
const LEASE_MARGIN_MS = EXPORT_IDLE_MS + 30_000;

/**
 * The `error` code in the body of each export refusal, stable for clients;
 * docs/API_REFERENCE.md lists them.
 */
export type ExportRefusalCode =
  | "export_running"
  | "server_busy"
  | "full_export_used"
  | "full_export_starts_used"
  | "download_limit_used"
  | "too_many_files"
  | ManuscriptRefused["code"]
  | "cursor_too_old"
  | "cursor_invalid";

/** The running exports of one kind in this process, and their limit. */
interface RunningExports {
  max: number;
  count: number;
  callers: Set<string>;
  projects: Set<string>;
  /** Starts the Redis keys of their leases. */
  leasePrefix: string;
}

function runningExports(max: number, leasePrefix: string): RunningExports {
  return {
    max,
    count: 0,
    callers: new Set(),
    projects: new Set(),
    leasePrefix,
  };
}

/** The Redis keys and the most starts of one kind of limited export. */
interface StartLimit {
  completedKey: string;
  startsKey: string;
  maxStarts: number;
}

/** The full export limits of a project as Redis reports them. */
type FullExportLimits =
  | { state: "allowed"; startsUsed: number }
  | {
      state: "refused";
      reason: "full_export_used" | "full_export_starts_used";
      /** Milliseconds until a full export is allowed. */
      waitMs: number;
      startsUsed: number;
    }
  | { state: "unknown" };

type Tx = Prisma.TransactionClient;
type IdWhere = { id: { gt: string } } | { id: { in: string[] } };

/** One array in the export body, read a page at a time in id order. */
interface Section {
  key: string;
  /** Incremental exports send only changed rows; others always send all. */
  incremental: boolean;
  /** Rows a page holds, ROW_BATCH unless they can be large. */
  batch?: number;
  /** `caller` is the user exporting; see memberNotes. */
  read(
    tx: Tx,
    projectId: string,
    where: IdWhere,
    caller: string,
  ): Promise<{ id: string }[]>;
}

/**
 * The members' notes an export holds: every shared note, and the exporter's
 * own private notes. Another member's private note is theirs alone, and the
 * owner can't read it in the export either (see NotesService).
 */
function exportedNotes(projectId: string, caller: string) {
  return {
    projectId,
    deletedAt: null,
    OR: [{ audience: { not: "PRIVATE" as const } }, { authorUserId: caller }],
  };
}

const byId = { id: "asc" } as const;

// Records are exported as stored, including the copy of the world's projectId
// that PrismaService omits from query results (see WORLD_COPY_MODELS).
const AS_STORED = { omit: { projectId: false } } as const;

const EXPORTED_IMAGE = {
  id: true,
  contentType: true,
  byteSize: true,
  width: true,
  height: true,
  createdAt: true,
  storageKey: true,
  sha256: true,
  variants: {
    select: { width: true, byteSize: true, storageKey: true, sha256: true },
  },
} as const;

/** Each can have several megabytes. */
const UNSAVED_TEXT_BATCH = 5;

const SECTIONS: Section[] = [
  {
    key: "entities",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.entity.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
        include: {
          character: true,
          location: true,
          organization: true,
          item: true,
          names: true,
          statuses: true,
          formerSlugs: true,
          textSections: { orderBy: byId },
          gallery: AS_STORED,
          entityTags: AS_STORED,
        },
      }),
  },
  {
    key: "itemTypes",
    incremental: false,
    read: (tx, projectId, where) =>
      tx.itemType.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  {
    key: "treeLayouts",
    incremental: false,
    read: (tx, projectId, where) =>
      tx.treeLayout.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
        include: { places: AS_STORED, levels: AS_STORED },
      }),
  },
  // Not in the world's history, so every export sends them whole.
  {
    key: "fieldExportNames",
    incremental: false,
    read: (tx, projectId, where) =>
      tx.fieldExportName.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  {
    key: "relationships",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.relationship.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  {
    key: "eras",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.era.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  {
    key: "timelineEvents",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.timelineEvent.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
        include: { entities: AS_STORED, textSections: { orderBy: byId } },
      }),
  },
  {
    key: "loreCategories",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.loreCategory.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  {
    key: "loreArticles",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.loreArticle.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
        include: {
          entities: AS_STORED,
          loreArticleTags: AS_STORED,
          textSections: { orderBy: byId },
        },
      }),
  },
  {
    key: "tags",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.tag.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  {
    key: "plotlines",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.plotline.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  {
    key: "plotStructures",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.plotStructure.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  {
    key: "plotPoints",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.plotPoint.findMany({
        where: { plotline: { projectId }, ...where },
        orderBy: byId,
        take: ROW_BATCH,
        ...AS_STORED,
        include: { entities: AS_STORED },
      }),
  },
  {
    key: "works",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.work.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  {
    key: "chapters",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.chapter.findMany({
        where: { work: { projectId }, ...where },
        orderBy: byId,
        take: ROW_BATCH,
        ...AS_STORED,
      }),
  },
  {
    key: "scenes",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.scene.findMany({
        where: { chapter: { work: { projectId } }, ...where },
        orderBy: byId,
        take: ROW_BATCH,
        ...AS_STORED,
        include: {
          characters: AS_STORED,
          settings: AS_STORED,
          arcs: AS_STORED,
        },
      }),
  },
  {
    key: "maps",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.map.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
        include: {
          placements: AS_STORED,
          routes: true,
          layers: { orderBy: [{ sortOrder: "asc" }, byId] },
          regions: {
            orderBy: byId,
            include: {
              shapes: { orderBy: [{ position: "asc" }, byId] },
            },
          },
        },
      }),
  },
  {
    key: "quests",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.quest.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
        include: {
          nodes: {
            orderBy: byId,
            include: { characters: { orderBy: { entityId: "asc" } } },
          },
          paths: { orderBy: byId },
        },
      }),
  },
  {
    key: "conversations",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.conversation.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
        include: { lines: { orderBy: byId } },
      }),
  },
  {
    key: "scriptTracks",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.scriptTrack.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
        include: { texts: { orderBy: { textId: "asc" } } },
      }),
  },
  // The database makes facts and their uses without a history entry when it
  // reads a condition that the previous release stored in words, so every
  // export sends both whole.
  {
    key: "storyFacts",
    incremental: false,
    read: (tx, projectId, where) =>
      tx.storyFact.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  {
    key: "storyFactUses",
    incremental: false,
    read: (tx, projectId, where) =>
      tx.storyFactUse.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  // Comments and notes aren't in the world's history, so every export sends
  // them whole. Deleted comments stay, without their text, as the head of
  // their replies.
  {
    key: "comments",
    incremental: false,
    read: (tx, projectId, where) =>
      tx.comment.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  // Removing a player deletes their grants without a history entry, so every
  // export sends these whole too.
  {
    key: "knowledgeGrants",
    incremental: false,
    read: (tx, projectId, where) =>
      tx.knowledgeGrant.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  {
    key: "memberNotes",
    incremental: false,
    read: (tx, projectId, where, caller) =>
      tx.memberNote.findMany({
        where: { ...exportedNotes(projectId, caller), ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
  },
  // Words that authors were told are kept though they aren't saved are in no
  // record and no history entry. Of the shared documents, only these are
  // exported: the others hold what their records do. What is kept of removed
  // sections (removed_sections) is left out, because they are deleted.
  {
    key: "unsavedTexts",
    incremental: false,
    batch: UNSAVED_TEXT_BATCH,
    read: (tx, projectId, where) =>
      readUnsavedTexts(tx, { projectId, ...where }, UNSAVED_TEXT_BATCH),
  },
];

/**
 * Where each kind of history entry points in the export. Kinds mapped to
 * null are written to small tables that every export sends whole. Outline
 * kinds record a reorder of a parent's children; see changedIds.
 */
const SECTION_OF: Record<LedgerModel, string | null> = {
  Entity: "entities",
  Relationship: "relationships",
  LoreArticle: "loreArticles",
  LoreCategory: "loreCategories",
  TimelineEvent: "timelineEvents",
  Era: "eras",
  Plotline: "plotlines",
  PlotPoint: "plotPoints",
  PlotStructure: "plotStructures",
  Work: "works",
  Chapter: "chapters",
  Scene: "scenes",
  Tag: "tags",
  Map: "maps",
  Quest: "quests",
  Conversation: "conversations",
  StoryFact: null,
  ScriptTrack: "scriptTracks",
  ItemType: null,
  TreeLayout: null,
  StyleGuide: null,
  EntityFieldSchema: null,
  BuiltInTypeAppearance: null,
  Project: null,
  WorkOutline: null,
  PlotlineOutline: null,
  LoreCategoryOrder: null,
};

/**
 * Which export record holds a row of each snapshot table: the section, and
 * the row's column with that record's id. With `through`, the column names a
 * row of that table instead, which the same record holds. Tables mapped to
 * null are sent whole by every export, or, like a secret section, are only
 * ever in a snapshot that also has the row of the record that holds them.
 */
const ROW_HOLDER: Record<
  Table,
  { section: string; column: string; through?: Table } | null
> = {
  entity: { section: "entities", column: "id" },
  character: { section: "entities", column: "entityId" },
  location: { section: "entities", column: "entityId" },
  organization: { section: "entities", column: "entityId" },
  item: { section: "entities", column: "entityId" },
  entityImage: { section: "entities", column: "entityId" },
  entityTag: { section: "entities", column: "entityId" },
  entityName: { section: "entities", column: "entityId" },
  entityStatus: { section: "entities", column: "entityId" },
  entityFormerSlug: { section: "entities", column: "entityId" },
  relationship: { section: "relationships", column: "id" },
  era: { section: "eras", column: "id" },
  timelineEvent: { section: "timelineEvents", column: "id" },
  timelineEventEntity: { section: "timelineEvents", column: "timelineEventId" },
  loreCategory: { section: "loreCategories", column: "id" },
  loreArticle: { section: "loreArticles", column: "id" },
  loreArticleEntity: { section: "loreArticles", column: "loreArticleId" },
  loreArticleTag: { section: "loreArticles", column: "loreArticleId" },
  tag: { section: "tags", column: "id" },
  plotline: { section: "plotlines", column: "id" },
  plotStructure: { section: "plotStructures", column: "id" },
  plotPoint: { section: "plotPoints", column: "id" },
  plotPointEntity: { section: "plotPoints", column: "plotPointId" },
  work: { section: "works", column: "id" },
  chapter: { section: "chapters", column: "id" },
  scene: { section: "scenes", column: "id" },
  sceneCharacter: { section: "scenes", column: "sceneId" },
  sceneSetting: { section: "scenes", column: "sceneId" },
  sceneArc: { section: "scenes", column: "sceneId" },
  project: null,
  styleGuide: null,
  entityFieldSchema: null,
  builtInTypeAppearance: null,
  itemType: null,
  treeLayout: null,
  treePlace: null,
  treeLevel: null,
  map: { section: "maps", column: "id" },
  mapLayer: { section: "maps", column: "mapId" },
  mapRegion: { section: "maps", column: "mapId" },
  mapRegionShape: { section: "maps", column: "mapId" },
  mapPlacement: { section: "maps", column: "mapId" },
  mapRoute: { section: "maps", column: "mapId" },
  quest: { section: "quests", column: "id" },
  questNode: { section: "quests", column: "questId" },
  questNodeCharacter: {
    section: "quests",
    column: "nodeId",
    through: "questNode",
  },
  questPath: { section: "quests", column: "questId" },
  conversation: { section: "conversations", column: "id" },
  conversationLine: { section: "conversations", column: "conversationId" },
  storyFact: null,
  storyFactUse: null,
  scriptTrack: { section: "scriptTracks", column: "id" },
  scriptText: { section: "scriptTracks", column: "trackId" },
  image: null,
  knowledgeGrant: null,
  textSection: null,
};

// Tables whose single-column key is the holder's id, so a pointer's keys
// name the holding record directly.
const TABLE_KEY_IS_HOLDER = new Set<Table>([
  "character",
  "location",
  "organization",
  "item",
]);

type SnapshotRow = Record<string, unknown>;

/**
 * The rows and cleared pointers in a stored snapshot (see RecordSnapshot):
 * its own rows and cascade, and its pointers, with those of quests,
 * conversations, grants, and map regions (see StoredRestore.questLinks,
 * knowledge, and mapLayers). Anything unexpected is read as empty rather than
 * trusted.
 */
function snapshotRows(stored: unknown): {
  rows: [Table, SnapshotRow[]][];
  pointers: { table: Table; keys: string[] }[];
} {
  const rows: [Table, SnapshotRow[]][] = [];
  const pointers: { table: Table; keys: string[] }[] = [];
  if (!stored || typeof stored !== "object") return { rows, pointers };
  const snapshot = stored as Partial<
    Record<
      | "rows"
      | "cascade"
      | "pointers"
      | "questLinks"
      | "knowledge"
      | "mapLayers",
      unknown
    >
  >;
  const questLinks = (snapshot.questLinks ?? {}) as Partial<
    Record<"cascade" | "pointers", unknown>
  >;
  const knowledge = (snapshot.knowledge ?? {}) as { pointers?: unknown };
  const mapLayers = (snapshot.mapLayers ?? {}) as { pointers?: unknown };
  for (const group of [snapshot.rows, snapshot.cascade, questLinks.cascade]) {
    if (!group || typeof group !== "object") continue;
    for (const [table, list] of Object.entries(group)) {
      if (table in ROW_HOLDER && Array.isArray(list)) {
        rows.push([table as Table, list as SnapshotRow[]]);
      }
    }
  }
  for (const list of [
    snapshot.pointers,
    questLinks.pointers,
    knowledge.pointers,
    mapLayers.pointers,
  ]) {
    if (!Array.isArray(list)) continue;
    for (const pointer of list as Partial<PointerRestore>[]) {
      if (
        pointer.table &&
        pointer.table in ROW_HOLDER &&
        Array.isArray(pointer.keys)
      ) {
        pointers.push({ table: pointer.table, keys: pointer.keys });
      }
    }
  }
  return { rows, pointers };
}

/**
 * The world's calendar before a change to the world. A field that the change
 * left alone is in the entry's view (see StoredRestore.fromView), and entries
 * from before worlds had calendars have it in neither.
 */
function calendarBefore({
  beforeData,
  restoreData,
}: Pick<LedgerEntry, "beforeData" | "restoreData">): unknown {
  const [row] =
    snapshotRows(restoreData).rows.find(
      ([table]) => table === "project",
    )?.[1] ?? [];
  const view = beforeData as SnapshotRow | null;
  return row?.timelineCalendar ?? view?.timelineCalendar ?? null;
}

/** The rows with one of these dates, as a label, a number, or in words. */
const holdingDate = (...dates: string[]) => ({
  OR: dates.flatMap((date) =>
    [date, `${date}Value`, `${date}Written`].map((column) => ({
      [column]: { not: null },
    })),
  ),
});

/**
 * The records with a date, by their section. In a standard calendar a date has
 * no number. Every event has a date, and grants are left out, as every export
 * sends all of them.
 */
async function datedRecords(
  tx: Tx,
  projectId: string,
): Promise<[section: string, ids: string[]][]> {
  const period = holdingDate("startDate", "endDate");
  const select = { id: true } as const;
  const [events, eras, relationships, entities, maps] = await Promise.all([
    tx.timelineEvent.findMany({ where: { projectId }, select }),
    tx.era.findMany({ where: { projectId }, select }),
    tx.relationship.findMany({ where: { projectId, ...period }, select }),
    tx.entity.findMany({
      where: {
        projectId,
        OR: [
          { names: { some: period } },
          { statuses: { some: holdingDate("date") } },
        ],
      },
      select,
    }),
    tx.map.findMany({
      where: {
        projectId,
        regions: {
          some: { shapes: { some: holdingDate("startDate") } },
        },
      },
      select,
    }),
  ]);
  return Object.entries({
    timelineEvents: events,
    eras,
    relationships,
    entities,
    maps,
  }).map(([section, rows]) => [section, rows.map(({ id }) => id)]);
}

/** The records that hold rows known only by their own ids. */
async function holderIdsOf(
  tx: Tx,
  table: Table,
  ids: string[],
): Promise<string[]> {
  const where = { id: { in: ids } };
  const entityId = { entityId: true } as const;
  switch (table) {
    case "entityName":
      return (await tx.entityName.findMany({ where, select: entityId })).map(
        (row) => row.entityId,
      );
    case "entityStatus":
      return (await tx.entityStatus.findMany({ where, select: entityId })).map(
        (row) => row.entityId,
      );
    case "entityFormerSlug":
      return (
        await tx.entityFormerSlug.findMany({ where, select: entityId })
      ).map((row) => row.entityId);
    case "questNode":
      return (
        await tx.questNode.findMany({ where, select: { questId: true } })
      ).map((row) => row.questId);
    case "mapRegion":
      return (
        await tx.mapRegion.findMany({ where, select: { mapId: true } })
      ).map((row) => row.mapId);
    case "mapRegionShape":
      return (
        await tx.mapRegionShape.findMany({ where, select: { mapId: true } })
      ).map((row) => row.mapId);
    case "conversationLine":
      return (
        await tx.conversationLine.findMany({
          where,
          select: { conversationId: true },
        })
      ).map((row) => row.conversationId);
    default:
      return [];
  }
}

/**
 * Everything a project holds, as stored: the owner's secrets are included,
 * so only the owner (or a key for this project) may request it. Images are
 * listed, not embedded; each has an immutable id, so a backup job downloads
 * only the ids it does not already have.
 *
 * The body is streamed a page at a time from one repeatable-read
 * transaction, so every table comes from the same snapshot and the export is
 * never held in memory whole. Its ETag comes from a fingerprint of that
 * snapshot (the history entries it can see, plus row counts and last-update
 * times per table), so an unchanged project answers 304 before any rows are
 * read.
 */
@Injectable()
export class ProjectExportService {
  private readonly logger = new Logger("ProjectExport");
  private readonly jsonExports = runningExports(
    MAX_CONCURRENT_EXPORTS,
    "export:running",
  );
  private readonly archives = runningExports(
    MAX_CONCURRENT_ARCHIVES,
    "export:archive-running",
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly redis: SharedRedis,
    private readonly images: ImagesService,
  ) {}

  /**
   * Writes the export of a project to `res`: 304 when `ifNoneMatch` names the
   * current ETag, otherwise the JSON body. With `since` (a cursor from an
   * earlier export) the large tables hold only records changed after it, and
   * `deleted` lists the ones removed. `caller` identifies who asked (a user
   * id); `deadlineMs` overrides the wall-clock limit.
   */
  async write(
    projectId: string,
    options: {
      caller: string;
      since?: string;
      ifNoneMatch?: string;
      deadlineMs?: number;
    },
    res: Response,
  ): Promise<void> {
    // The cursor's signature and the full export limits are checked before
    // any snapshot work. Whether history still reaches the cursor is checked
    // inside the snapshot, so retention cannot prune it in between.
    const since = options.since
      ? this.readCursor(options.since, projectId)
      : null;
    // A conditional request may end in a 304, which does not count against
    // the limits; it reads only the fingerprint before claiming a start.
    if (since === null && !options.ifNoneMatch) {
      await this.checkFullExportLimits(projectId, res, { countStart: false });
    }
    const outcome = await this.stream(
      this.jsonExports,
      projectId,
      options,
      res,
      (tx, out) =>
        this.writeFromSnapshot(tx, projectId, since, options, res, out),
    );
    // A full export counts against the day's allowance once its whole body
    // has gone out; one that stops before then only counts as a start.
    if (since === null && outcome === "sent" && (await sentInFull(res))) {
      await this.recordCompletedFullExport(projectId);
    }
  }

  /**
   * Writes a project to `res` as a ZIP archive: Markdown files to read, or
   * the tables of docs/GAME_DATA_EXPORT.md. It runs as a full export does,
   * from one snapshot and with the same time limit, but in the archives' own
   * slots, and counts against its own format's starts.
   */
  async writeArchive(
    projectId: string,
    options: {
      format: ArchiveFormat;
      caller: string;
      /** Whether game data holds the world's secrets; Markdown always does. */
      secrets: boolean;
      deadlineMs?: number;
    },
    res: Response,
  ): Promise<void> {
    const { format, caller } = options;
    // Before the snapshot, so that it holds the names it exports.
    if (format === "game-data") await nameWorldFields(this.prisma, projectId);
    await this.stream(
      this.archives,
      projectId,
      options,
      res,
      async (tx, out) => {
        const project = await tx.project.findUniqueOrThrow({
          where: { id: projectId },
          include: { styleGuide: true },
        });
        const noteWhere = exportedNotes(projectId, caller);
        if (
          format === "markdown" &&
          (await markdownRecordCount(tx, projectId, noteWhere)) >
            MAX_MARKDOWN_RECORDS
        ) {
          throw exportRefusal(
            HttpStatus.UNPROCESSABLE_ENTITY,
            "too_many_files",
            "This world has more records than one ZIP file can hold. Export it as JSON.",
          );
        }
        const limits = await this.startLimits(
          projectId,
          archiveLimit(projectId, format),
          Date.now(),
          { claimStart: true },
        );
        if (limits.state === "refused") {
          throw archiveRefused(res, format, limits.waitMs);
        }
        res
          .status(200)
          .setHeader("Content-Type", "application/zip")
          .setHeader("Cache-Control", "private, no-store")
          .setHeader(
            "Content-Disposition",
            attachment(project.slug, format, "zip"),
          );
        const exportedAt = new Date();
        const zip = new ZipStream(out, exportedAt);
        if (format === "markdown") {
          await writeMarkdown(tx, project, { exportedAt, noteWhere }, zip);
        } else {
          await writeGameData(
            tx,
            project,
            { exportedAt, secrets: options.secrets },
            zip,
          );
        }
        await zip.end();
      },
    );
  }

  /**
   * Writes a work's text to `res` as a Word or EPUB file, in the archives'
   * slots. The whole file is made before the response begins, so whatever
   * fails until then is an ordinary error, and it is sent with its length,
   * so a client can tell one that was cut off.
   */
  async writeManuscript(
    projectId: string,
    download: ManuscriptDownload,
    options: {
      caller: string;
      reader: Visibility;
      /** Overrides MANUSCRIPT_LIMIT_MS. */
      limitMs?: number;
    },
    res: Response,
  ): Promise<void> {
    await this.run(this.archives, projectId, options, res, async (out) => {
      const gone = new AbortController();
      res.once("close", () => gone.abort());
      // The client may have left while the lease was taken.
      if (res.destroyed) gone.abort();
      const deadline = Date.now() + (options.limitMs ?? MANUSCRIPT_LIMIT_MS);
      try {
        gone.signal.throwIfAborted();
        // The snapshot ends before the slow work, which needs no database.
        const source = await this.prisma.$transaction(
          (tx) => readManuscript(tx, projectId, download, options.reader),
          { isolationLevel: "RepeatableRead", timeout: 30_000 },
        );
        gone.signal.throwIfAborted();
        const limits = await this.startLimits(
          projectId,
          archiveLimit(projectId, "manuscript"),
          Date.now(),
          { claimStart: true },
        );
        if (limits.state === "refused") {
          throw archiveRefused(res, "manuscript", limits.waitMs);
        }
        const pictures = await loadPictures(
          this.images,
          source,
          deadline,
          gone.signal,
        );
        const file = await buildManuscript(
          {
            format: download.format,
            layout: download.layout,
            manuscript: { ...source.manuscript, pictures },
          },
          { limitMs: deadline - Date.now(), signal: gone.signal },
        );
        res.setTimeout(EXPORT_IDLE_MS, () => res.destroy());
        res
          .status(200)
          .setHeader("Content-Type", MANUSCRIPT_TYPES[download.format])
          .setHeader("Content-Length", file.length)
          .setHeader("Cache-Control", "private, no-store")
          .setHeader(
            "Content-Disposition",
            attachment(source.workSlug, null, download.format),
          );
        for (let sent = 0; sent < file.length; sent += SEND_BYTES) {
          await out.write(file.subarray(sent, sent + SEND_BYTES));
        }
      } catch (error) {
        throw manuscriptError(error);
      }
    });
  }

  /** Runs an export whose `body` streams from one snapshot; see `run`. */
  private stream<T>(
    running: RunningExports,
    projectId: string,
    options: { caller: string; deadlineMs?: number },
    res: Response,
    body: (tx: Tx, out: ExportWriter) => Promise<T>,
  ): Promise<T | undefined> {
    return this.run(running, projectId, options, res, (out, limitMs) => {
      res.setTimeout(EXPORT_IDLE_MS, () => res.destroy());
      return this.prisma.$transaction((tx) => body(tx, out), {
        isolationLevel: "RepeatableRead",
        timeout: limitMs + 5_000,
        maxWait: 10_000,
      });
    });
  }

  /**
   * Runs one export and ends its response: takes a slot of its kind and the
   * caller's and the project's leases, and calls `body` with a writer that
   * stops at the time limit. Returns what `body` did, or undefined for an
   * export that failed after its response began, whose connection is closed.
   */
  private async run<T>(
    running: RunningExports,
    projectId: string,
    options: { caller: string; deadlineMs?: number },
    res: Response,
    body: (out: ExportWriter, limitMs: number) => Promise<T>,
  ): Promise<T | undefined> {
    if (
      running.callers.has(options.caller) ||
      running.projects.has(projectId)
    ) {
      throw stillRunning(res, running.callers.has(options.caller));
    }
    if (running.count >= running.max) {
      res.setHeader("Retry-After", "30");
      throw exportRefusal(
        HttpStatus.SERVICE_UNAVAILABLE,
        "server_busy",
        "Too many exports are running on this server. Try again in a minute.",
      );
    }
    running.count += 1;
    running.callers.add(options.caller);
    running.projects.add(projectId);
    const limitMs = options.deadlineMs ?? EXPORT_TIMEOUT_MS;
    const lease = randomUUID();
    let outcome: T | undefined;
    let failure: { error: unknown } | null = null;
    try {
      await this.takeLease(
        projectId,
        options.caller,
        lease,
        limitMs + LEASE_MARGIN_MS,
        res,
        running.leasePrefix,
      );
      const out = new ExportWriter(res, Date.now() + limitMs);
      outcome = await body(out, limitMs);
    } catch (error) {
      failure = { error };
    } finally {
      // Freed before the response ends, so a client that has the whole body
      // and starts its next export at once never finds this one running.
      running.count -= 1;
      running.callers.delete(options.caller);
      running.projects.delete(projectId);
      // Also after a take whose answer was lost: Redis may have taken it.
      await this.releaseLease(
        projectId,
        options.caller,
        lease,
        running.leasePrefix,
      );
    }
    if (failure) {
      this.endFailed(projectId, res, failure.error);
      return undefined;
    }
    res.end();
    return outcome;
  }

  /** Answers an export that failed: an error, or a cut-off body. */
  private endFailed(projectId: string, res: Response, error: unknown) {
    if (!res.headersSent) {
      // Nobody is left to answer.
      if (res.destroyed) return;
      throw error;
    }
    // The status line is gone; ending the connection early is the only way
    // left to tell the client the body is incomplete.
    if (error instanceof ExportStopped) {
      if (error.reason === "deadline") {
        this.logger.warn(
          `Export of project ${projectId} stopped at its time limit`,
        );
      }
    } else {
      this.logger.error(
        `Export of project ${projectId} failed mid-stream: ${(error as Error).message}`,
      );
    }
    res.destroy();
  }

  /**
   * Writes the export from one snapshot, all but ending the response: the
   * caller ends it once the export no longer counts as running.
   */
  private async writeFromSnapshot(
    tx: Tx,
    projectId: string,
    since: CursorPlace | null,
    options: { caller: string; ifNoneMatch?: string; since?: string },
    res: Response,
    out: ExportWriter,
  ): Promise<"not-modified" | "sent"> {
    // The first statement fixes the transaction's snapshot. Its xmin is the
    // oldest transaction still running then: everything older is committed
    // and visible here. The next export reads history entries written by
    // transactions from xmin on, so an entry that commits after this
    // snapshot is found however long its transaction ran and whatever time
    // it was stamped with. Entries already visible here may be sent again;
    // a client saves by id, so that is harmless.
    const [snapshot] = await tx.$queryRaw<
      { xmin: string; at: Date }[]
    >`SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS xmin,
        transaction_timestamp() AS at`;
    const cursor = { xmin: BigInt(snapshot!.xmin), at: snapshot!.at };
    const exportedAt = new Date();
    if (since !== null) await this.assertHistoryReaches(tx, projectId, since);
    const etag = await this.etag(tx, projectId, options.caller);
    if (options.ifNoneMatch === etag) {
      res.setHeader("ETag", etag);
      res.setHeader("Cache-Control", "private, no-cache");
      // The client's copy matches this snapshot, so a cursor taken here is
      // as good as the one it holds, and renewing it keeps a world that does
      // not change from running past the cursor's lifetime.
      res.setHeader(CURSOR_HEADER, this.issueCursor(projectId, cursor));
      res.status(304);
      return "not-modified";
    }

    const changed = since ? await this.changedIds(tx, projectId, since) : null;
    if (!since) {
      await this.checkFullExportLimits(projectId, res, { countStart: true });
    }
    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "private, no-cache");
    const project = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
      include: { styleGuide: true },
    });
    const [entityFieldSchemas, builtInTypeAppearances] = [
      await tx.entityFieldSchema.findMany({ where: { projectId } }),
      await tx.builtInTypeAppearance.findMany({ where: { projectId } }),
    ];

    res.status(200).setHeader("Content-Type", "application/json");
    await out.write(
      `{"format":${JSON.stringify(EXPORT_FORMAT)},"version":${EXPORT_VERSION}` +
        `,"containsSecrets":true` +
        `,"exportedAt":${JSON.stringify(exportedAt.toISOString())}` +
        `,"since":${JSON.stringify(options.since ?? null)}` +
        `,"cursor":${JSON.stringify(this.issueCursor(projectId, cursor))}` +
        `,"project":${JSON.stringify(project)}` +
        `,"entityFieldSchemas":${JSON.stringify(entityFieldSchemas)}` +
        `,"builtInTypeAppearances":${JSON.stringify(builtInTypeAppearances)}`,
    );

    const deleted: { type: string; id: string }[] = [];
    for (const section of SECTIONS) {
      const only =
        changed && section.incremental
          ? [...(changed.get(section.key) ?? [])].sort()
          : null;
      const written = await this.writeSection(
        tx,
        projectId,
        options.caller,
        section,
        only,
        out,
      );
      for (const id of only ?? []) {
        if (!written.has(id)) deleted.push({ type: section.key, id });
      }
    }
    await this.writeImages(tx, projectId, out);
    if (changed) await out.write(`,"deleted":${JSON.stringify(deleted)}`);
    await out.write("}");
    return "sent";
  }

  /** Streams one section; returns the ids it wrote. */
  private async writeSection(
    tx: Tx,
    projectId: string,
    caller: string,
    section: Section,
    only: string[] | null,
    out: ExportWriter,
  ): Promise<Set<string>> {
    const written = new Set<string>();
    await out.write(`,${JSON.stringify(section.key)}:[`);
    const emit = async (rows: { id: string }[]) => {
      if (!rows.length) return;
      const prefix = written.size ? "," : "";
      rows.forEach((row) => written.add(row.id));
      await out.write(
        prefix + rows.map((row) => JSON.stringify(row)).join(","),
      );
    };
    if (only) {
      for (let i = 0; i < only.length; i += ROW_BATCH) {
        const chunk = only.slice(i, i + ROW_BATCH);
        await emit(
          await section.read(tx, projectId, { id: { in: chunk } }, caller),
        );
      }
    } else {
      let after = "";
      for (;;) {
        const rows = await section.read(
          tx,
          projectId,
          { id: { gt: after } },
          caller,
        );
        await emit(rows);
        if (rows.length < (section.batch ?? ROW_BATCH)) break;
        after = rows[rows.length - 1]!.id;
      }
    }
    await out.write("]");
    return written;
  }

  /**
   * The image list. Each image names its original and resized copies with
   * their size, ETag, and a signed download link that works until
   * `imageLinksExpireAt`, so a backup can fetch them straight from storage;
   * the ETags let it skip files it already has.
   */
  private async writeImages(tx: Tx, projectId: string, out: ExportWriter) {
    const expiresIn = this.config.imageLinkTtlSeconds;
    await out.write(
      `,"imageLinksExpireAt":${JSON.stringify(new Date(Date.now() + expiresIn * 1000).toISOString())},"images":[`,
    );
    let after = "";
    let first = true;
    for (;;) {
      const rows = await tx.image.findMany({
        where: { projectId, id: { gt: after } },
        orderBy: byId,
        take: ROW_BATCH,
        select: EXPORTED_IMAGE,
      });
      if (rows.length) {
        const entries = await Promise.all(
          rows.map((image) => this.imageEntry(image, expiresIn)),
        );
        await out.write(
          (first ? "" : ",") +
            entries.map((entry) => JSON.stringify(entry)).join(","),
        );
        first = false;
      }
      if (rows.length < ROW_BATCH) break;
      after = rows[rows.length - 1]!.id;
    }
    await out.write("]");
  }

  /**
   * Fresh signed links for images of a project, for a backup whose links ran
   * out before it finished. Ids that are not images of the project are
   * listed in `missing`. The caller has checked the requester owns the
   * project.
   */
  async imageLinks(projectId: string, imageIds: string[]) {
    const expiresIn = this.config.imageLinkTtlSeconds;
    const rows = await this.prisma.image.findMany({
      where: { projectId, id: { in: imageIds } },
      orderBy: byId,
      select: EXPORTED_IMAGE,
    });
    const found = new Set(rows.map((row) => row.id));
    return {
      imageLinksExpireAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
      images: await Promise.all(
        rows.map((image) => this.imageEntry(image, expiresIn)),
      ),
      missing: [...new Set(imageIds)].filter((id) => !found.has(id)),
    };
  }

  private async imageEntry(
    image: Prisma.ImageGetPayload<{ select: typeof EXPORTED_IMAGE }>,
    expiresIn: number,
  ) {
    const { storageKey, sha256, variants, ...fields } = image;
    const link = (key: string) => this.images.downloadUrl(key, expiresIn);
    return {
      ...fields,
      url: this.config.imageUrl(image.id),
      files: [
        {
          variant: "original",
          contentType: image.contentType,
          byteSize: image.byteSize,
          width: image.width,
          height: image.height,
          etag: originalEtag(image),
          sha256,
          downloadUrl: await link(storageKey),
        },
        ...(await Promise.all(
          [...variants]
            .sort((a, b) => a.width - b.width)
            .map(async (variant) => ({
              variant: `w${variant.width}`,
              contentType: VARIANT_CONTENT_TYPE,
              byteSize: variant.byteSize,
              width: variant.width,
              etag: `"${image.id}@w${variant.width}"`,
              sha256: variant.sha256,
              downloadUrl: await link(variant.storageKey),
            })),
        )),
      ],
    };
  }

  /**
   * The records each incremental section must send: everything a history
   * entry since the cursor points at, whether it still exists or not.
   */
  private async changedIds(
    tx: Tx,
    projectId: string,
    since: CursorPlace,
  ): Promise<Map<string, Set<string>>> {
    const entries = await tx.ledgerEntry.findMany({
      where: { projectId, ...writtenSince(since) },
      select: {
        targetModel: true,
        targetId: true,
        beforeData: true,
        restoreData: true,
        undoOfEntryId: true,
      },
    });
    // An undo restores what the undone entry's snapshot holds, such as the
    // relationships an entity delete removed.
    const undone = await tx.ledgerEntry.findMany({
      where: {
        id: {
          in: entries.flatMap((e) =>
            e.undoOfEntryId ? [e.undoOfEntryId] : [],
          ),
        },
      },
      select: { restoreData: true },
    });
    const changed = new Map<string, Set<string>>();
    const add = (key: string, ids: string[]) => {
      const set = changed.get(key) ?? new Set<string>();
      ids.forEach((id) => set.add(id));
      changed.set(key, set);
    };
    const reorderedWorks: string[] = [];
    const reorderedPlotlines: string[] = [];
    const changedFacts: string[] = [];
    let categoriesReordered = false;

    for (const { targetModel, targetId } of entries) {
      if (!(targetModel in SECTION_OF)) {
        throw new Error(`History entry for unknown model ${targetModel}`);
      }
      const model = targetModel as LedgerModel;
      const key = SECTION_OF[model];
      if (key) add(key, [targetId]);
      else if (model === "WorkOutline") reorderedWorks.push(targetId);
      else if (model === "PlotlineOutline") reorderedPlotlines.push(targetId);
      else if (model === "LoreCategoryOrder") categoriesReordered = true;
      else if (model === "StoryFact") changedFacts.push(targetId);
    }

    // Rows a change removed or altered besides its own record: rows deleted
    // with it (a deleted entity's relationships and links) and rows whose
    // pointer to it was cleared (a relationship that started at a deleted
    // event). Each counts as a change to the record that holds it.
    const namedRows = new Map<Table, string[]>();
    const nameRows = (table: Table, ids: string[]) =>
      namedRows.set(table, [...(namedRows.get(table) ?? []), ...ids]);
    for (const { restoreData } of [...entries, ...undone]) {
      const snapshot = snapshotRows(restoreData);
      for (const [table, rows] of snapshot.rows) {
        const holder = ROW_HOLDER[table];
        if (!holder) continue;
        const ids = rows.flatMap((row) => {
          const id = row[holder.column];
          return typeof id === "string" ? [id] : [];
        });
        if (holder.through) nameRows(holder.through, ids);
        else add(holder.section, ids);
      }
      for (const pointer of snapshot.pointers) {
        const holder = ROW_HOLDER[pointer.table];
        if (!holder) continue;
        if (holder.column === "id" || TABLE_KEY_IS_HOLDER.has(pointer.table)) {
          add(holder.section, pointer.keys);
        } else {
          nameRows(pointer.table, pointer.keys);
        }
      }
    }
    // Pointers on an entity's names, status changes, and former slugs, on a
    // quest's cards, on a conversation's lines, and on a map's regions and their shapes name
    // those rows by their own id; the export sends them with the record that holds them.
    for (const [table, ids] of namedRows) {
      add(ROW_HOLDER[table]!.section, await holderIdsOf(tx, table, ids));
    }

    // A new name for a fact changes onlyIf and makesTrue wherever it is used.
    if (changedFacts.length) {
      const uses = await tx.storyFactUse.findMany({
        where: { projectId, factId: { in: changedFacts } },
        select: {
          node: { select: { questId: true } },
          path: { select: { questId: true } },
          line: { select: { conversationId: true } },
        },
      });
      add(
        "quests",
        uses.flatMap(({ node, path }) => (node ?? path)?.questId ?? []),
      );
      add(
        "conversations",
        uses.flatMap(({ line }) => line?.conversationId ?? []),
      );
    }

    // A reorder changes the position of every child, so all of them are sent.
    if (reorderedWorks.length) {
      const chapters = await tx.chapter.findMany({
        where: { workId: { in: reorderedWorks }, work: { projectId } },
        select: { id: true },
      });
      add(
        "chapters",
        chapters.map((c) => c.id),
      );
      const scenes = await tx.scene.findMany({
        where: {
          chapter: { workId: { in: reorderedWorks }, work: { projectId } },
        },
        select: { id: true },
      });
      add(
        "scenes",
        scenes.map((s) => s.id),
      );
    }
    if (reorderedPlotlines.length) {
      const points = await tx.plotPoint.findMany({
        where: {
          plotlineId: { in: reorderedPlotlines },
          plotline: { projectId },
        },
        select: { id: true },
      });
      add(
        "plotPoints",
        points.map((p) => p.id),
      );
    }
    // A changed calendar has one entry and gives every date a new position.
    if (await this.calendarChanged(tx, projectId, entries)) {
      for (const [key, ids] of await datedRecords(tx, projectId)) add(key, ids);
    }
    if (categoriesReordered) {
      const categories = await tx.loreCategory.findMany({
        where: { projectId },
        select: { id: true },
      });
      add(
        "loreCategories",
        categories.map((c) => c.id),
      );
    }
    return changed;
  }

  /**
   * Whether an entry changed the world's months: whether the calendar before
   * any of them differs from the one the world has now.
   */
  private async calendarChanged(
    tx: Tx,
    projectId: string,
    entries: readonly Pick<
      LedgerEntry,
      "targetModel" | "beforeData" | "restoreData"
    >[],
  ): Promise<boolean> {
    const ofProject = entries.filter((e) => e.targetModel === "Project");
    if (ofProject.length === 0) return false;
    const { timelineCalendar } = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { timelineCalendar: true },
    });
    const now = JSON.stringify(timelineCalendar ?? null);
    return ofProject.some(
      (entry) => JSON.stringify(calendarBefore(entry)) !== now,
    );
  }

  /**
   * Whether the project may have a full export now, for a client planning
   * its next one. It reads the same Redis state, through the same check, as
   * the export's own refusal, and changes nothing. While Redis cannot
   * answer, the state is `unknown`: the export itself is then allowed (see
   * checkFullExportLimits), but saying so would promise what the limits may
   * not allow once Redis is back.
   */
  async fullExportAllowance(projectId: string): Promise<FullExportAllowance> {
    const now = Date.now();
    const limits = await this.fullExportLimits(projectId, now, {
      claimStart: false,
    });
    if (limits.state === "unknown") {
      return {
        state: "unknown",
        reason: null,
        nextAllowedAt: null,
        startsUsed: null,
        startsRemaining: null,
      };
    }
    const startsRemaining = Math.max(
      0,
      MAX_FULL_EXPORT_STARTS - limits.startsUsed,
    );
    if (limits.state === "allowed") {
      return {
        state: "allowed",
        reason: null,
        nextAllowedAt: null,
        startsUsed: limits.startsUsed,
        startsRemaining,
      };
    }
    return {
      state: "refused",
      reason: limits.reason,
      nextAllowedAt: new Date(now + limits.waitMs).toISOString(),
      startsUsed: limits.startsUsed,
      startsRemaining,
    };
  }

  /**
   * Refuses a full export with 429 and the seconds until another is allowed
   * while its project has had a completed full export in the last day, or
   * has started MAX_FULL_EXPORT_STARTS. With `countStart`, for a full export
   * that will send a body, an allowed one counts as a start; a check before
   * the snapshot does not count, so a 304 never does. The counters are in
   * Redis, shared by every API process; while Redis cannot answer, the
   * export is allowed, as rate limits are.
   */
  private async checkFullExportLimits(
    projectId: string,
    res: Response,
    { countStart }: { countStart: boolean },
  ) {
    const limits = await this.fullExportLimits(projectId, Date.now(), {
      claimStart: countStart,
    });
    if (limits.state === "refused") throw fullExportRefused(res, limits);
  }

  /**
   * The project's full export limits at `now`, the one check behind both
   * the export's refusal and fullExportAllowance. With `claimStart`, an
   * allowed export counts as a start in the same Redis call. `unknown` when
   * Redis cannot answer.
   */
  private fullExportLimits(
    projectId: string,
    now: number,
    options: { claimStart: boolean },
  ): Promise<FullExportLimits> {
    const limit = {
      completedKey: fullExportKey(projectId),
      startsKey: fullExportStartsKey(projectId),
      maxStarts: MAX_FULL_EXPORT_STARTS,
    };
    return this.startLimits(projectId, limit, now, options);
  }

  private async startLimits(
    projectId: string,
    { completedKey, startsKey, maxStarts }: StartLimit,
    now: number,
    { claimStart }: { claimStart: boolean },
  ): Promise<FullExportLimits> {
    let answer: [number, number, number];
    try {
      if (!this.redis.ready) return { state: "unknown" };
      answer = (await this.redis.eval(
        claimStart ? CLAIM_FULL_EXPORT_START : FULL_EXPORT_STATUS,
        2,
        completedKey,
        startsKey,
        now,
        FULL_EXPORT_INTERVAL_MS,
        maxStarts,
        randomUUID(),
        `(${now - FULL_EXPORT_INTERVAL_MS}`,
      )) as [number, number, number];
    } catch (error) {
      this.logger.warn(
        `Could not read project ${projectId}'s export limits: ${(error as Error).message}`,
      );
      return { state: "unknown" };
    }
    const [limit, waitMs, startsUsed] = answer;
    if (limit === 0) return { state: "allowed", startsUsed };
    return {
      state: "refused",
      reason: limit === 1 ? "full_export_used" : "full_export_starts_used",
      waitMs: Math.max(waitMs, 0),
      startsUsed,
    };
  }

  /** Uses the project's completed full export for the next day. */
  private async recordCompletedFullExport(projectId: string) {
    try {
      if (!this.redis.ready) return;
      await this.redis.set(
        fullExportKey(projectId),
        "1",
        "PX",
        FULL_EXPORT_INTERVAL_MS,
      );
    } catch (error) {
      this.logger.warn(
        `Could not record project ${projectId}'s completed full export: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Takes the caller's and the project's export lease under `token`, or
   * refuses with 429 while an export in another process holds either. While
   * Redis cannot answer, the export runs with only this process's guard, as
   * rate limits do.
   */
  private async takeLease(
    projectId: string,
    caller: string,
    token: string,
    ttlMs: number,
    res: Response,
    prefix: string,
  ): Promise<void> {
    let held: number;
    try {
      if (!this.redis.ready) return;
      held = (await this.redis.eval(
        TAKE_LEASE,
        2,
        callerLeaseKey(prefix, caller),
        projectLeaseKey(prefix, projectId),
        token,
        ttlMs,
      )) as number;
    } catch (error) {
      this.logger.warn(
        `Could not check for running exports, allowing it: ${(error as Error).message}`,
      );
      return;
    }
    if (held !== 0) throw stillRunning(res, held === 1);
  }

  /**
   * Gives back the lease taken under `token`; compare-and-delete, so never
   * one another export holds.
   */
  private async releaseLease(
    projectId: string,
    caller: string,
    token: string,
    prefix: string,
  ) {
    try {
      if (!this.redis.ready) return;
      await this.redis.eval(
        RELEASE_LEASE,
        2,
        callerLeaseKey(prefix, caller),
        projectLeaseKey(prefix, projectId),
        token,
      );
    } catch (error) {
      this.logger.warn(
        `Could not release an export lease of project ${projectId}; it expires on its own: ${(error as Error).message}`,
      );
    }
  }

  /**
   * The snapshot a cursor names, after checking it is one this server issued
   * for this project (400 otherwise) and that it is recent enough (410).
   */
  private readCursor(token: string, projectId: string): CursorPlace {
    const invalid = exportRefusal(
      HttpStatus.BAD_REQUEST,
      "cursor_invalid",
      "since must be the cursor of an earlier export of this project.",
    );
    const [payload, signature, extra] = token.split(".");
    if (!payload || !signature || extra !== undefined) throw invalid;
    const expected = this.sign(payload);
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw invalid;
    }
    let body: { p?: unknown; x?: unknown; s?: unknown; t?: unknown };
    try {
      body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
      throw invalid;
    }
    if (
      body.p !== projectId ||
      typeof body.x !== "string" ||
      !/^\d{1,19}$/.test(body.x) ||
      (body.s !== undefined && typeof body.s !== "number") ||
      typeof body.t !== "number"
    ) {
      throw invalid;
    }
    if (Date.now() - body.t > CURSOR_LIFETIME_MS) throw cursorTooOld();
    return {
      xmin: BigInt(body.x),
      at: typeof body.s === "number" ? new Date(body.s) : null,
    };
  }

  /** A cursor for this project at `place`, signed so no client can forge one. */
  private issueCursor(projectId: string, { xmin, at }: CursorPlace): string {
    const payload = Buffer.from(
      JSON.stringify({
        p: projectId,
        x: xmin.toString(),
        // The snapshot's time by the database's clock, and now by this one's.
        s: at?.getTime(),
        t: Date.now(),
      }),
    ).toString("base64url");
    return `${payload}.${this.sign(payload).toString("base64url")}`;
  }

  private sign(payload: string): Buffer {
    return createHmac("sha256", this.config.exportCursorSecret)
      .update(payload)
      .digest();
  }

  /**
   * Refuses a cursor that reaches past the history the project keeps:
   * deletions recorded before it are gone. Run in the export's snapshot, so
   * the history checked is the history the export reads.
   */
  private async assertHistoryReaches(
    tx: Tx,
    projectId: string,
    since: CursorPlace,
  ) {
    // Retention deletes the oldest entries first. While the project's
    // creation is kept, nothing has been deleted; otherwise history from the
    // cursor on is complete while some kept entry was written before it, by
    // an older transaction or before transactions were recorded.
    const creation = await tx.ledgerEntry.findFirst({
      where: { projectId, operation: "CREATE", targetModel: "Project" },
      select: { id: true },
    });
    const beforeCursor = creation
      ? null
      : await tx.ledgerEntry.findFirst({
          where: {
            projectId,
            ...writtenBefore(since),
          },
          select: { id: true },
        });
    if (!creation && !beforeCursor) {
      throw cursorTooOld();
    }
  }

  /**
   * A fingerprint of the project as this snapshot sees it, the same for a
   * full and an incremental request, so a client that has applied its last
   * export can send that export's ETag with its new cursor. A write recorded
   * in history adds an entry to those the snapshot sees, or gives the entry it
   * extends (an automatic save) its own transaction id, and the counts
   * and last-update times catch writes that history does not record, such
   * as image uploads and stored resized copies. The set is digested whole,
   * not by its newest entry, so a write whose transaction commits late, with
   * an older entry, changes it too. Retention pruning also changes it, which
   * costs at most an unneeded 200.
   */
  private async etag(
    tx: Tx,
    projectId: string,
    caller: string,
  ): Promise<string> {
    const inProject = { projectId };
    const [history] = await tx.$queryRaw<{ entries: number; digest: string }[]>`
      SELECT count(*)::int AS entries,
             coalesce(bit_xor(hashtextextended(
               concat_ws(':', id, "xactId",
                 extract(epoch FROM "xactStartedAt")), 0)), 0)::text AS digest
        FROM ledger_entries
       WHERE "projectId" = ${projectId}`;
    const project = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { updatedAt: true, styleGuide: { select: { updatedAt: true } } },
    });
    const fingerprint = {
      version: EXPORT_VERSION,
      history,
      project,
      entities: await tx.entity.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      itemTypes: await tx.itemType.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      // A change to a tree's places writes its layout's updatedAt.
      treeLayouts: await tx.treeLayout.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      // A name never changes, and none is ever removed.
      fieldExportNames: await tx.fieldExportName.count({ where: inProject }),
      entityFieldSchemas: await tx.entityFieldSchema.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      builtInTypeAppearances: await tx.builtInTypeAppearance.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      relationships: await tx.relationship.count({ where: inProject }),
      knowledgeGrants: await tx.knowledgeGrant.count({ where: inProject }),
      eras: await tx.era.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      timelineEvents: await tx.timelineEvent.count({ where: inProject }),
      loreCategories: await tx.loreCategory.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      loreArticles: await tx.loreArticle.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      tags: await tx.tag.count({ where: inProject }),
      plotlines: await tx.plotline.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      plotStructures: await tx.plotStructure.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      plotPoints: await tx.plotPoint.aggregate({
        where: { plotline: inProject },
        _count: true,
        _max: { updatedAt: true },
      }),
      works: await tx.work.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      chapters: await tx.chapter.aggregate({
        where: { work: inProject },
        _count: true,
        _max: { updatedAt: true },
      }),
      scenes: await tx.scene.aggregate({
        where: { chapter: { work: inProject } },
        _count: true,
        _max: { updatedAt: true },
      }),
      maps: await tx.map.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      quests: await tx.quest.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      conversations: await tx.conversation.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      storyFacts: await tx.storyFact.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      scriptTracks: await tx.scriptTrack.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      storyFactUses: await usesFingerprint(tx, projectId),
      images: await tx.image.aggregate({
        where: inProject,
        _count: true,
        _max: { createdAt: true },
      }),
      comments: await tx.comment.aggregate({
        where: inProject,
        _count: true,
        _max: { updatedAt: true },
      }),
      // Only the notes this export holds, so another member's private
      // writing doesn't show through the ETag.
      memberNotes: await tx.memberNote.aggregate({
        where: exportedNotes(projectId, caller),
        _count: true,
        _max: { updatedAt: true },
      }),
      unsavedTexts: await tx.textDocument.aggregate({
        where: { ...inProject, unsavedState: { not: null } },
        _count: true,
        _max: { updatedAt: true },
      }),
      // The variant backfill stores copies without touching their image.
      imageVariants: await tx.imageVariant.count({
        where: { image: inProject },
      }),
      // The fingerprint backfill fills in sha256 without touching anything
      // else either.
      fingerprintedImages: await tx.image.count({
        where: { ...inProject, sha256: { not: null } },
      }),
      fingerprintedVariants: await tx.imageVariant.count({
        where: { image: inProject, sha256: { not: null } },
      }),
    };
    const hash = createHash("sha256").update(JSON.stringify(fingerprint));
    return `"${hash.digest("hex").slice(0, 32)}"`;
  }
}

/**
 * Changes with any condition or outcome. They have no time of their own, and
 * the database writes some without touching the quest or conversation. The
 * hashes are combined in any order, so nothing is sorted.
 */
async function usesFingerprint(
  tx: Prisma.TransactionClient,
  projectId: string,
) {
  const [uses] = await tx.$queryRaw<{ count: number; hash: string | null }[]>`
    SELECT count(*)::int AS "count",
           bit_xor(hashtextextended(u::text, 0))::text AS "hash"
    FROM "story_fact_uses" u WHERE u."projectId" = ${projectId}`;
  return uses;
}

/**
 * Whether every byte of a response that has ended went out to the client:
 * true once it finishes, false when its connection closes first.
 */
function sentInFull(res: Response): Promise<boolean> {
  if (res.writableFinished) return Promise.resolve(true);
  if (res.destroyed) return Promise.resolve(false);
  return new Promise((resolve) => {
    const done = () => {
      res.off("finish", done);
      res.off("close", done);
      resolve(res.writableFinished);
    };
    res.on("finish", done);
    res.on("close", done);
  });
}

/** Renews the client's cursor on a 304; a 200 carries it in the body. */
const CURSOR_HEADER = "Loreum-Export-Cursor";

// The full export limits as they stand, changing nothing. Returns
// {0, 0, used} while a full export is allowed, {1, wait, used} after a
// completed full export in the interval, and {2, wait, used} while the
// interval holds the most starts; `wait` is the milliseconds until one is
// allowed and `used` the starts in the interval. KEYS: completed key, starts
// key. ARGV: now, interval, max starts, an id for the start (used only by
// CLAIM_FULL_EXPORT_START), and the exclusive lower bound of the interval's
// starts, "(" followed by now minus the interval.
const FULL_EXPORT_LIMITS = `
local used = redis.call("ZCOUNT", KEYS[2], ARGV[5], "+inf")
local done = redis.call("PTTL", KEYS[1])
if done > 0 then return {1, done, used} end
if used >= tonumber(ARGV[3]) then
  local oldest = redis.call("ZRANGEBYSCORE", KEYS[2], ARGV[5], "+inf", "WITHSCORES", "LIMIT", 0, 1)
  return {2, tonumber(oldest[2]) + ARGV[2] - ARGV[1], used}
end`;

const FULL_EXPORT_STATUS = `${FULL_EXPORT_LIMITS}
return {0, 0, used}`;

// As FULL_EXPORT_STATUS, and when allowed counts a start, dropping starts
// older than the interval.
const CLAIM_FULL_EXPORT_START = `${FULL_EXPORT_LIMITS}
redis.call("ZREMRANGEBYSCORE", KEYS[2], "-inf", ARGV[1] - ARGV[2])
redis.call("ZADD", KEYS[2], ARGV[1], ARGV[4])
redis.call("PEXPIRE", KEYS[2], ARGV[2])
return {0, 0, used + 1}`;

// Takes both leases or neither. Returns 0 when taken, 1 when the caller's is
// held, 2 when the project's is. KEYS: caller, project. ARGV: token, ttl.
const TAKE_LEASE = `
if redis.call("EXISTS", KEYS[1]) == 1 then return 1 end
if redis.call("EXISTS", KEYS[2]) == 1 then return 2 end
redis.call("SET", KEYS[1], ARGV[1], "PX", ARGV[2])
redis.call("SET", KEYS[2], ARGV[1], "PX", ARGV[2])
return 0`;

// Deletes each key only while it still holds the lease's token.
const RELEASE_LEASE = `
for _, key in ipairs(KEYS) do
  if redis.call("GET", key) == ARGV[1] then redis.call("DEL", key) end
end
return 0`;

function callerLeaseKey(prefix: string, caller: string): string {
  return `${prefix}:caller:${caller}`;
}

function projectLeaseKey(prefix: string, projectId: string): string {
  return `${prefix}:project:${projectId}`;
}

function fullExportStartsKey(projectId: string): string {
  return `export:full-starts:${projectId}`;
}

function fullExportKey(projectId: string): string {
  return `export:full:${projectId}`;
}

/**
 * An export refusal: its status, a stable `error` code a client can act on
 * (the message may change), and the message.
 */
function exportRefusal(
  status: HttpStatus,
  error: ExportRefusalCode,
  message: string,
): HttpException {
  return new HttpException({ statusCode: status, error, message }, status);
}

function stillRunning(res: Response, byCaller: boolean): HttpException {
  res.setHeader("Retry-After", "30");
  return exportRefusal(
    HttpStatus.TOO_MANY_REQUESTS,
    "export_running",
    byCaller
      ? "One of your exports is still running. Wait for it to finish, then try again."
      : "An export of this project is still running. Wait for it to finish, then try again.",
  );
}

function fullExportRefused(
  res: Response,
  { reason, waitMs }: Extract<FullExportLimits, { state: "refused" }>,
): HttpException {
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil(waitMs / 1000))));
  return exportRefusal(
    HttpStatus.TOO_MANY_REQUESTS,
    reason,
    reason === "full_export_used"
      ? "One completed full export of a project is allowed per day, and this project has had one. Pass the cursor from your last export as since to get what changed; incremental exports are not limited this way."
      : `A project's full export can be started ${MAX_FULL_EXPORT_STARTS} times a day, completed or not, and this project has used them. Pass the cursor from your last export as since to get what changed; incremental exports are not limited this way.`,
  );
}

/** Nothing sets an archive's completed key, so only its starts are limited. */
function archiveLimit(projectId: string, format: LimitedDownload): StartLimit {
  return {
    completedKey: `export:archive-completed:${format}:${projectId}`,
    startsKey: `export:archive-starts:${format}:${projectId}`,
    maxStarts: MAX_ARCHIVE_STARTS[format],
  };
}

function archiveRefused(
  res: Response,
  format: LimitedDownload,
  waitMs: number,
): HttpException {
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil(waitMs / 1000))));
  return exportRefusal(
    HttpStatus.TOO_MANY_REQUESTS,
    "download_limit_used",
    `A project can be exported as ${DOWNLOAD_NAMES[format]} ${MAX_ARCHIVE_STARTS[format]} times a day, and this one has used them.`,
  );
}

/** The answer to a manuscript that couldn't be made. */
function manuscriptError(error: unknown): unknown {
  const refusal =
    error instanceof ManuscriptTooLarge ? tooLarge("text", "parts") : error;
  return refusal instanceof ManuscriptRefused
    ? exportRefusal(
        HttpStatus.UNPROCESSABLE_ENTITY,
        refusal.code,
        refusal.message,
      )
    : error;
}

/** Whether an archive was refused because its project used the day's. */
export function isArchiveLimitRefusal(error: unknown): boolean {
  if (!(error instanceof HttpException)) return false;
  const body = error.getResponse();
  const code: ExportRefusalCode = "download_limit_used";
  return typeof body === "object" && "error" in body && body.error === code;
}

function cursorTooOld(): HttpException {
  return exportRefusal(
    HttpStatus.GONE,
    "cursor_too_old",
    "This cursor is too old to export changes from. Run a full export (without since) and use its cursor; a project can have one completed full export a day.",
  );
}
