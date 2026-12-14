import { createHash, createHmac, randomUUID, timingSafeEqual } from "crypto";
import {
  BadRequestException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Response } from "express";
import { Prisma } from "../../generated/prisma/client";
import type {
  LedgerModel,
  PointerRestore,
  Table,
} from "../audit/record-snapshot";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { SharedRedis } from "../redis/shared-redis";
import { ImagesService } from "../images/images.service";
import { VARIANT_CONTENT_TYPE } from "../images/image-variants";

export const EXPORT_FORMAT = "loreum-export";
export const EXPORT_VERSION = 1;

/** Exports one API process streams at once; more get 503. */
export const MAX_CONCURRENT_EXPORTS = 2;
// A caller, or a project, has one export running at a time, so one caller
// cannot take every slot.

// Rows read per query while streaming.
const ROW_BATCH = 500;
/** How long a cursor can be used; an older one needs a full export. */
export const CURSOR_LIFETIME_MS = 7 * 24 * 60 * 60_000;
/** A project may have one full export (without since) in this interval. */
export const FULL_EXPORT_INTERVAL_MS = 24 * 60 * 60_000;
// Wall-clock limit for a whole export, including time waiting on a slow
// reader; past it the connection is closed and the slot freed.
const EXPORT_TIMEOUT_MS = 10 * 60_000;
// A connection that accepts no bytes for this long is closed.
const EXPORT_IDLE_MS = 60_000;

type Tx = Prisma.TransactionClient;
type IdWhere = { id: { gt: string } } | { id: { in: string[] } };

/** One array in the export body, read a page at a time in id order. */
interface Section {
  key: string;
  /** Incremental exports send only changed rows; others always send all. */
  incremental: boolean;
  read(tx: Tx, projectId: string, where: IdWhere): Promise<{ id: string }[]>;
}

const byId = { id: "asc" } as const;

const EXPORTED_IMAGE = {
  id: true,
  contentType: true,
  byteSize: true,
  width: true,
  height: true,
  createdAt: true,
  storageKey: true,
  variants: { select: { width: true, byteSize: true, storageKey: true } },
} as const;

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
          gallery: true,
          entityTags: true,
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
        include: { entities: true },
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
        include: { entities: true, loreArticleTags: true },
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
    key: "plotPoints",
    incremental: true,
    read: (tx, projectId, where) =>
      tx.plotPoint.findMany({
        where: { plotline: { projectId }, ...where },
        orderBy: byId,
        take: ROW_BATCH,
        include: { entities: true },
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
        include: { characters: true, settings: true, arcs: true },
      }),
  },
  {
    key: "maps",
    incremental: false,
    read: (tx, projectId, where) =>
      tx.map.findMany({
        where: { projectId, ...where },
        orderBy: byId,
        take: ROW_BATCH,
      }),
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
  Work: "works",
  Chapter: "chapters",
  Scene: "scenes",
  Tag: "tags",
  ItemType: null,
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
 * the row's column with that record's id. Tables mapped to null are sent
 * whole by every export.
 */
const ROW_HOLDER: Record<Table, { section: string; column: string } | null> = {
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
  map: null,
  image: null,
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
 * its own rows and cascade, and its pointers. Anything unexpected is read as
 * empty rather than trusted.
 */
function snapshotRows(stored: unknown): {
  rows: [Table, SnapshotRow[]][];
  pointers: { table: Table; keys: string[] }[];
} {
  const rows: [Table, SnapshotRow[]][] = [];
  const pointers: { table: Table; keys: string[] }[] = [];
  if (!stored || typeof stored !== "object") return { rows, pointers };
  const snapshot = stored as Partial<
    Record<"rows" | "cascade" | "pointers", unknown>
  >;
  for (const group of [snapshot.rows, snapshot.cascade]) {
    if (!group || typeof group !== "object") continue;
    for (const [table, list] of Object.entries(group)) {
      if (table in ROW_HOLDER && Array.isArray(list)) {
        rows.push([table as Table, list as SnapshotRow[]]);
      }
    }
  }
  if (Array.isArray(snapshot.pointers)) {
    for (const pointer of snapshot.pointers as Partial<PointerRestore>[]) {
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

async function entityIdsOf(
  tx: Tx,
  table: Table,
  ids: string[],
): Promise<string[]> {
  const where = { id: { in: ids } };
  const select = { entityId: true } as const;
  const rows =
    table === "entityName"
      ? await tx.entityName.findMany({ where, select })
      : table === "entityStatus"
        ? await tx.entityStatus.findMany({ where, select })
        : table === "entityFormerSlug"
          ? await tx.entityFormerSlug.findMany({ where, select })
          : [];
  return rows.map((row) => row.entityId);
}

/** Ends an export mid-stream: the client left, or time ran out. */
class ExportStopped extends Error {
  constructor(
    readonly reason: "client-gone" | "deadline",
    /** Of the export's time, how much went to waiting for the client to read. */
    readonly waitedOnClientMs = 0,
    readonly elapsedMs = 0,
  ) {
    super(reason);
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
 * never held in memory whole. Its ETag comes from a fingerprint (the newest
 * history entry plus row counts and last-update times per table), so an
 * unchanged project answers 304 before any rows are read.
 */
@Injectable()
export class ProjectExportService {
  private readonly logger = new Logger("ProjectExport");
  private running = 0;
  private readonly callers = new Set<string>();
  private readonly projects = new Set<string>();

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
    // The cursor and the daily limit are checked before any snapshot work.
    const since = options.since
      ? this.readCursor(options.since, projectId)
      : null;
    if (since !== null) await this.assertHistoryReaches(projectId, since);
    // A conditional request may end in a 304, which does not use the day's
    // full export; it reads only the fingerprint before claiming it.
    else if (!options.ifNoneMatch) {
      await this.assertFullExportAllowed(projectId, res);
    }
    if (this.callers.has(options.caller) || this.projects.has(projectId)) {
      res.setHeader("Retry-After", "30");
      throw new HttpException(
        this.callers.has(options.caller)
          ? "One of your exports is still running. Wait for it to finish, then try again."
          : "An export of this project is still running. Wait for it to finish, then try again.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (this.running >= MAX_CONCURRENT_EXPORTS) {
      res.setHeader("Retry-After", "30");
      throw new ServiceUnavailableException(
        "Too many exports are running on this server. Try again in a minute.",
      );
    }
    this.running += 1;
    this.callers.add(options.caller);
    this.projects.add(projectId);
    const limitMs = options.deadlineMs ?? EXPORT_TIMEOUT_MS;
    const deadline = Date.now() + limitMs;
    res.setTimeout(EXPORT_IDLE_MS, () => res.destroy());
    const allowance: { token: string | null } = { token: null };
    try {
      await this.prisma.$transaction(
        (tx) =>
          this.writeFromSnapshot(
            tx,
            projectId,
            since,
            options,
            res,
            deadline,
            allowance,
          ),
        {
          isolationLevel: "RepeatableRead",
          timeout: limitMs + 5_000,
          maxWait: 10_000,
        },
      );
    } catch (error) {
      if (allowance.token && serverFault(error)) {
        await this.releaseDailyFullExport(projectId, allowance.token);
      }
      if (!res.headersSent) throw error;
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
    } finally {
      this.running -= 1;
      this.callers.delete(options.caller);
      this.projects.delete(projectId);
    }
  }

  private async writeFromSnapshot(
    tx: Tx,
    projectId: string,
    since: bigint | null,
    options: { ifNoneMatch?: string; since?: string },
    res: Response,
    deadline: number,
    allowance: { token: string | null },
  ) {
    // The first statement fixes the transaction's snapshot. Its xmin is the
    // oldest transaction still running then: everything older is committed
    // and visible here. The next export reads history entries written by
    // transactions from xmin on, so an entry that commits after this
    // snapshot is found however long its transaction ran and whatever time
    // it was stamped with. Entries already visible here may be sent again;
    // a client saves by id, so that is harmless.
    const [snapshot] = await tx.$queryRaw<
      { xmin: string }[]
    >`SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS xmin`;
    const cursor = BigInt(snapshot!.xmin);
    const exportedAt = new Date();
    const etag = await this.etag(tx, projectId, since);
    if (options.ifNoneMatch === etag) {
      res.setHeader("ETag", etag);
      res.setHeader("Cache-Control", "private, no-cache");
      res.status(304).end();
      return;
    }

    const changed = since ? await this.changedIds(tx, projectId, since) : null;
    if (!since) {
      allowance.token = await this.claimDailyFullExport(projectId, res);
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
    const out = new JsonWriter(res, deadline);
    await out.write(
      `{"format":${JSON.stringify(EXPORT_FORMAT)},"version":${EXPORT_VERSION}` +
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
    res.end();
  }

  /** Streams one section; returns the ids it wrote. */
  private async writeSection(
    tx: Tx,
    projectId: string,
    section: Section,
    only: string[] | null,
    out: JsonWriter,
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
        await emit(await section.read(tx, projectId, { id: { in: chunk } }));
      }
    } else {
      let after = "";
      for (;;) {
        const rows = await section.read(tx, projectId, {
          id: { gt: after },
        });
        await emit(rows);
        if (rows.length < ROW_BATCH) break;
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
  private async writeImages(tx: Tx, projectId: string, out: JsonWriter) {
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
    const { storageKey, variants, ...fields } = image;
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
          etag: `"${image.id}"`,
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
    since: bigint,
  ): Promise<Map<string, Set<string>>> {
    const entries = await tx.ledgerEntry.findMany({
      where: { projectId, xactId: { gte: since } },
      select: {
        targetModel: true,
        targetId: true,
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
    }

    // Rows a change removed or altered besides its own record: rows deleted
    // with it (a deleted entity's relationships and links) and rows whose
    // pointer to it was cleared (a relationship that started at a deleted
    // event). Each counts as a change to the record that holds it.
    const namedRows = new Map<Table, string[]>();
    for (const { restoreData } of [...entries, ...undone]) {
      const snapshot = snapshotRows(restoreData);
      for (const [table, rows] of snapshot.rows) {
        const holder = ROW_HOLDER[table];
        if (!holder) continue;
        add(
          holder.section,
          rows.flatMap((row) => {
            const id = row[holder.column];
            return typeof id === "string" ? [id] : [];
          }),
        );
      }
      for (const pointer of snapshot.pointers) {
        const holder = ROW_HOLDER[pointer.table];
        if (!holder) continue;
        if (holder.column === "id" || TABLE_KEY_IS_HOLDER.has(pointer.table)) {
          add(holder.section, pointer.keys);
        } else {
          namedRows.set(pointer.table, [
            ...(namedRows.get(pointer.table) ?? []),
            ...pointer.keys,
          ]);
        }
      }
    }
    // Pointers on an entity's names, status changes, and former slugs name
    // those rows by their own id; the export sends them with their entity.
    for (const [table, ids] of namedRows) {
      add("entities", await entityIdsOf(tx, table, ids));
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
   * Refuses a full export while the project's daily one is used, before any
   * snapshot work. The allowance is claimed only once the export will send a
   * body (claimDailyFullExport), so a 304 does not use it.
   */
  private async assertFullExportAllowed(projectId: string, res: Response) {
    let waitMs: number;
    try {
      if (!this.redis.ready) return;
      waitMs = await this.redis.pttl(fullExportKey(projectId));
    } catch (error) {
      this.logger.warn(
        `Could not check the daily full export limit, allowing it: ${(error as Error).message}`,
      );
      return;
    }
    // -2: no export today; -1 cannot happen, the key always expires.
    if (waitMs > 0) throw fullExportRefused(res, waitMs);
  }

  /**
   * The xmin a cursor carries, after checking it is one this server issued
   * for this project (400 otherwise) and that it is recent enough (410).
   */
  private readCursor(token: string, projectId: string): bigint {
    const invalid = new BadRequestException(
      "since must be the cursor of an earlier export of this project.",
    );
    const [payload, signature, extra] = token.split(".");
    if (!payload || !signature || extra !== undefined) throw invalid;
    const expected = this.sign(payload);
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw invalid;
    }
    let body: { p?: unknown; x?: unknown; t?: unknown };
    try {
      body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
      throw invalid;
    }
    if (
      body.p !== projectId ||
      typeof body.x !== "string" ||
      !/^\d{1,19}$/.test(body.x) ||
      typeof body.t !== "number"
    ) {
      throw invalid;
    }
    if (Date.now() - body.t > CURSOR_LIFETIME_MS) throw cursorTooOld();
    return BigInt(body.x);
  }

  /** A cursor for this project at `xmin`, signed so no client can forge one. */
  private issueCursor(projectId: string, xmin: bigint): string {
    const payload = Buffer.from(
      JSON.stringify({ p: projectId, x: xmin.toString(), t: Date.now() }),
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
   * deletions recorded before it are gone.
   */
  private async assertHistoryReaches(projectId: string, since: bigint) {
    // Retention deletes the oldest entries first. While the project's
    // creation is kept, nothing has been deleted; otherwise history from the
    // cursor on is complete while some kept entry was written before it, by
    // an older transaction or before transactions were recorded.
    const creation = await this.prisma.ledgerEntry.findFirst({
      where: { projectId, operation: "CREATE", targetModel: "Project" },
      select: { id: true },
    });
    const beforeCursor = creation
      ? null
      : await this.prisma.ledgerEntry.findFirst({
          where: {
            projectId,
            OR: [{ xactId: { lt: since } }, { xactId: null }],
          },
          select: { id: true },
        });
    if (!creation && !beforeCursor) {
      throw cursorTooOld();
    }
  }

  /**
   * Gives back the day's full export claimed with `token`. Compare-and-delete,
   * so a request can only remove its own claim, never one a later export
   * made after this claim expired.
   */
  private async releaseDailyFullExport(projectId: string, token: string) {
    try {
      if (this.redis.ready) {
        await this.redis.eval(
          RELEASE_OWN_CLAIM,
          1,
          fullExportKey(projectId),
          token,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Could not give back project ${projectId}'s daily full export: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Counts a full export against its project's one-a-day allowance, or
   * refuses it with 429 and the seconds until the next one is allowed. Called
   * only for a full export that will send a body, so a 304 does not count.
   * The counter is in Redis, shared by every API process; while Redis cannot
   * answer, the export is allowed, as rate limits are.
   */
  private async claimDailyFullExport(
    projectId: string,
    res: Response,
  ): Promise<string | null> {
    const key = fullExportKey(projectId);
    const token = randomUUID();
    let waitMs: number;
    try {
      if (!this.redis.ready) return null;
      const claimed =
        (await this.redis.set(
          key,
          token,
          "PX",
          FULL_EXPORT_INTERVAL_MS,
          "NX",
        )) === "OK";
      if (claimed) return token;
      waitMs = await this.redis.pttl(key);
    } catch (error) {
      this.logger.warn(
        `Could not check the daily full export limit, allowing it: ${(error as Error).message}`,
      );
      return null;
    }
    throw fullExportRefused(res, waitMs);
  }

  /**
   * Changes whenever the export's content would: a write recorded in history
   * moves its head, and the counts and last-update times catch writes that
   * history does not record, such as image uploads.
   */
  private async etag(
    tx: Tx,
    projectId: string,
    since: bigint | null,
  ): Promise<string> {
    const inProject = { projectId };
    const head = await tx.ledgerEntry.findFirst({
      where: inProject,
      orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
      select: { id: true },
    });
    const project = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { updatedAt: true, styleGuide: { select: { updatedAt: true } } },
    });
    const fingerprint = {
      version: EXPORT_VERSION,
      since: since?.toString() ?? null,
      head: head?.id ?? null,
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
      images: await tx.image.aggregate({
        where: inProject,
        _count: true,
        _max: { createdAt: true },
      }),
    };
    const hash = createHash("sha256").update(JSON.stringify(fingerprint));
    return `"${hash.digest("hex").slice(0, 32)}"`;
  }
}

/**
 * Writes to a response, waiting when its buffer is full, but never past the
 * export's deadline: a client that stops reading would otherwise hold an
 * export slot forever.
 */
class JsonWriter {
  private readonly startedAt = Date.now();
  private waitedMs = 0;

  constructor(
    private readonly res: Response,
    private readonly deadline: number,
  ) {}

  async write(text: string) {
    this.check();
    if (this.res.write(text)) return;
    const waitStarted = Date.now();
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.res.off("drain", done);
        this.res.off("close", done);
        resolve();
      };
      const timer = setTimeout(done, Math.max(0, this.deadline - Date.now()));
      this.res.on("drain", done);
      this.res.on("close", done);
    });
    this.waitedMs += Date.now() - waitStarted;
    this.check();
  }

  private check() {
    if (this.res.destroyed) throw new ExportStopped("client-gone");
    if (Date.now() >= this.deadline) {
      this.res.destroy();
      throw new ExportStopped(
        "deadline",
        this.waitedMs,
        Date.now() - this.startedAt,
      );
    }
  }
}

// Deletes the key only while it still holds the caller's token.
const RELEASE_OWN_CLAIM = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0`;

/**
 * Whether a failed full export failed on the server's side, and so gives
 * back the day's allowance: a database or internal error, or the time limit
 * reached while the server was producing the body. A limit reached while
 * mostly waiting for the client to read, or a client that went away, keeps
 * the allowance used; otherwise a client could read slowly on purpose and
 * take full exports without limit.
 */
function serverFault(error: unknown): boolean {
  if (!(error instanceof ExportStopped)) return true;
  if (error.reason === "client-gone") return false;
  return error.waitedOnClientMs * 2 < error.elapsedMs;
}

function fullExportKey(projectId: string): string {
  return `export:full:${projectId}`;
}

function fullExportRefused(res: Response, waitMs: number): HttpException {
  res.setHeader(
    "Retry-After",
    String(Math.max(1, Math.ceil(Math.max(waitMs, 0) / 1000))),
  );
  return new HttpException(
    "One full export of a project is allowed per day. Pass the cursor from your last export as since to get what changed; incremental exports are not limited this way.",
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

function cursorTooOld(): GoneException {
  return new GoneException(
    "This cursor is too old to export changes from. Run a full export (without since) and use its cursor; full exports are limited to one a day.",
  );
}
