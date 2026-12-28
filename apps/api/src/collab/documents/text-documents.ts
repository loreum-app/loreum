import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { newSectionId, RichTextError } from "@loreum/rich-text";
import { repairSharedDocument } from "@loreum/rich-text/shared";
import {
  CLIENT_ID_PATTERN,
  COLLAB_FRAGMENT,
  COLLAB_SCHEMA_VERSION,
  SECTION_LIMITS,
} from "@loreum/types";
import {
  applyUpdate,
  Doc,
  encodeStateAsUpdate,
  encodeStateVectorFromUpdate,
  mergeUpdates,
  type Transaction,
} from "yjs";
import type { Prisma } from "../../../generated/prisma/client";
import { AuditLedgerService } from "../../audit/audit-ledger.service";
import {
  type AuditContext,
  auditContextFromUser,
} from "../../audit/audit.types";
import {
  existingRecords,
  type LedgerModel,
  lockRecord,
} from "../../audit/record-snapshot";
import { writeRecordTexts } from "../../audit/record-texts";
import { whenWorldIsFree, WorldBusy } from "../../common/database-conflicts";
import { PROSE_MAX } from "../../common/prose-limits";
import { AppConfig } from "../../config/app.config";
import { PrismaService } from "../../prisma/prisma.service";
import { reportUnshared } from "../../sections/removed-sections";
import { SECTION_SOURCE } from "../../sections/section-reads";
import { sectionMarker } from "../../sections/section-text";
import { saveSections } from "../../sections/section-writes";
import { WikiRevalidationService } from "../../wiki-revalidation/wiki-revalidation.service";
import { Visibility } from "../../world-access/visibility";
import { roomName, type TextRoom } from "../room";
import {
  type LoadedText,
  RoomDocuments,
  RoomGone,
  RoomRestarted,
  SERVER_CHANGE,
  TextBusy,
  TextFromLaterRelease,
  TextTooComplex,
  type Unsaved,
} from "../room-documents";
import { DatabaseTurns } from "./database-turns";
import { MarkdownBusy, MarkdownThread } from "./markdown-thread";
import {
  type ReadResult,
  type ReadTask,
  sharedSchema,
  type SharedText,
} from "./markdown-worker";
import {
  canHaveSections,
  markersByField,
  readRecordText,
  type RecordText,
  sameText,
  shownSections,
  type TextSectionBody,
} from "./record-text";
import { unreadableItems } from "./unreadable-content";

type Tx = Prisma.TransactionClient;

const TRANSACTION = { maxWait: 10_000, timeout: 30_000 };

/** A repair that isn't part of a save, so it must start one. */
const REPAIR = { source: "local" } as const;

/** What the sweep leaves alone, because a room may have it open. */
const DAY_MS = 24 * 60 * 60 * 1000;
const SWEEP_AFTER_MS = DAY_MS;
const SWEEP_BATCH = 500;
/** How long who could read a removed section can be put back. */
const REMOVED_SECTIONS_KEPT_MS = 30 * DAY_MS;
/** How long a removed section that comes back is still noticed. */
const REMOVED_SECTIONS_KNOWN_MS = 365 * DAY_MS;

/**
 * How often a text is converted again because something else changed it
 * between the conversion and taking its record's lock.
 */
const TRIES = 5;
/**
 * How many of the process's database connections (DATABASE_POOL_SIZE, 10 by
 * default) saves and refreshes use at once, and how many people who open a
 * text do. The rest stay free for ordinary requests.
 */
const SAVING_CONNECTIONS = 4;
const OPENING_CONNECTIONS = 2;
/** Saves of one document that fail in a row before its authors are told. */
const FAILURES_BEFORE_TELLING = 3;
/** Twice what a room can hold: the newest damaged state and one before it. */
const DAMAGED_BYTES = 6 * 1024 * 1024;

const EMPTY_STATE = encodeStateAsUpdate(new Doc());

/** Everything of a row but the states, which can be large. */
const ROW = {
  id: true,
  epoch: true,
  schemaVersion: true,
  version: true,
  tables: true,
  syncedText: true,
  syncedSections: true,
} as const satisfies Prisma.TextDocumentSelect;

/** The same with what a save merges. */
const STATES = {
  ...ROW,
  state: true,
  unsavedState: true,
  unsavedByIds: true,
  unsavedReason: true,
  unsavedMessage: true,
} as const satisfies Prisma.TextDocumentSelect;

type Row = Prisma.TextDocumentGetPayload<{ select: typeof ROW }>;
type RowWithStates = Prisma.TextDocumentGetPayload<{ select: typeof STATES }>;

/** What this process keeps about a document that is open in it. */
interface OpenDocument {
  epoch: string;
  /** The row's version that the document has everything of. */
  version: number;
  /** The text that blocks nobody changed are written back from. */
  base: RecordText;
  /** Sections with a new id that authors were not told about yet. */
  separated: Set<string>;
  /** Whom conversions are made for that no save asks for. */
  people: string[];
  /** Saves that failed since the last one that didn't. */
  failures: number;
  /** The last save or refresh of the document; the next waits for it. */
  turn: Promise<unknown>;
}

/**
 * The documents of co-edited texts, stored in text_documents.
 *
 * The record's own column stays the text that everyone reads. A row holds the
 * shared document and the text it stands for (`syncedText` and
 * `syncedSections`), and both are always written together. So whenever the
 * column differs from the synced text, something other than a room wrote it,
 * and `upToDate` applies that difference to the stored document. Every load,
 * save, and refresh does this first, which is how forms, MCP, undo, renames,
 * and a release without this table reach a room, and why a room never
 * overwrites them.
 *
 * Converting a text can take seconds, so it is done without a transaction. The
 * result is stored under the record's lock, and only when the text and its row
 * are still what was converted. Otherwise all of it is done again.
 *
 * Opening, saving, and refreshing take turns at the database (see
 * DatabaseTurns), and hold none during a conversion or while they wait for a
 * large change to the text's world (see whenFree). Storing texts unsaved
 * while the process stops takes none, since it has little time and no
 * requests to answer.
 */
@Injectable()
export class TextDocuments extends RoomDocuments {
  private readonly documents = new WeakMap<Doc, OpenDocument>();
  /** The documents that rooms of this process have open, by room name. */
  private readonly inRooms = new Map<string, Doc>();
  private readonly saving = new DatabaseTurns(SAVING_CONNECTIONS);
  private readonly opening = new DatabaseTurns(OPENING_CONNECTIONS);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: AuditLedgerService,
    private readonly markdown: MarkdownThread,
    private readonly wiki: WikiRevalidationService,
    private readonly config: AppConfig,
  ) {
    super();
  }

  async open(room: TextRoom, userId: string): Promise<string> {
    const document = this.inRooms.get(roomName(room));
    const live = document && encodeStateAsUpdate(document);
    return (await this.upToDate(this.opening, room, [userId], live)).epoch;
  }

  async load(
    room: TextRoom,
    document: Doc,
    userId: string,
  ): Promise<LoadedText> {
    await this.upToDate(this.opening, room, [userId]);
    const row = await this.opening.take(() => findRow(this.prisma, room));
    if (!row) throw new RoomGone();
    assertKnownSchema(row);
    applyUpdate(document, row.state, SERVER_CHANGE);
    if (row.unsavedState) {
      applyUpdate(document, row.unsavedState, SERVER_CHANGE);
      // The API stores no document with such content but as unsaved.
      if (unreadableItems(document, schemaOf(room)).length) {
        throw new TextFromLaterRelease();
      }
    }
    this.documents.set(document, {
      epoch: row.epoch,
      version: row.version,
      base: syncedOf(row),
      separated: new Set(),
      people: [userId],
      failures: 0,
      turn: Promise.resolve(),
    });
    const name = roomName(room);
    this.inRooms.set(name, document);
    document.on("destroy", () => {
      if (this.inRooms.get(name) === document) this.inRooms.delete(name);
    });
    this.repairIfPossible(room, document, REPAIR);
    return { epoch: row.epoch, unsaved: row.unsavedState && unsavedOf(row) };
  }

  save(
    room: TextRoom,
    document: Doc,
    contributorIds: string[],
  ): Promise<Unsaved | null> {
    // Editors pause on a damaged document, so it is repaired without waiting
    // for the save, which repairs what the merge damages.
    this.repairIfPossible(room, document, SERVER_CHANGE);
    // Encoded before anything is awaited, so that it holds the changes of
    // these contributors and no later one's.
    const live = encodeStateAsUpdate(document);
    return this.inTurn(document, (open) =>
      this.saveOpen(room, document, open, live, contributorIds),
    );
  }

  refresh(room: TextRoom, document: Doc): Promise<void> {
    return this.inTurn(document, async (open) => {
      const live = encodeStateAsUpdate(document);
      let row: Row;
      try {
        row = await this.upToDate(this.saving, room, open.people, live);
        if (row.epoch !== open.epoch) throw new OtherEpoch();
      } catch (error) {
        if (!cannotMerge(error)) throw error;
        const live = encodeStateAsUpdate(document);
        await this.keep(this.saving, room, open, live, []);
        throw new RoomRestarted();
      }
      if (row.version === open.version) return;
      const stored = await this.saving.take(() => findRow(this.prisma, room));
      // A row of another epoch is found by the next refresh.
      if (stored?.epoch !== open.epoch) return;
      applyUpdate(document, stored.state, SERVER_CHANGE);
      open.version = stored.version;
      open.base = syncedOf(stored);
      this.repairIfPossible(room, document, REPAIR);
    });
  }

  async storeUnsaved(
    room: TextRoom,
    document: Doc,
    contributorIds: string[],
  ): Promise<void> {
    const open = this.openOf(document);
    const live = encodeStateAsUpdate(document);
    await this.keep(null, room, open, live, contributorIds);
  }

  removeUnreadable(
    room: TextRoom,
    document: Doc,
    { beforeState }: Transaction,
  ): boolean {
    const items = unreadableItems(document, schemaOf(room), beforeState);
    if (!items.length) return false;
    document.transact((transaction) => {
      // Deleting one deletes what it holds.
      for (const item of items) if (!item.deleted) item.delete(transaction);
    }, REPAIR);
    return true;
  }

  async unshared(room: TextRoom): Promise<string[]> {
    if (!canHaveSections(room)) return [];
    const sections = await this.saving.take(async () => {
      const row = await this.prisma.textDocument.findUnique({
        where: keyOf(room),
        select: { unsharedSectionIds: true },
      });
      if (!row?.unsharedSectionIds.length) return [];
      const { model, id, field } = room;
      return this.prisma.textSection.findMany({
        where: {
          id: { in: row.unsharedSectionIds },
          [SECTION_SOURCE[model]]: id,
          field,
        },
        select: { id: true, _count: { select: { knowledgeGrants: true } } },
        orderBy: { id: "asc" },
      });
    });
    const shared = sections.filter((row) => row._count.knowledgeGrants > 0);
    // An author who takes a reader away later knows of it.
    if (shared.length) {
      await this.sectionsSeen(
        room,
        shared.map((row) => row.id),
      );
    }
    return sections
      .filter((row) => row._count.knowledgeGrants === 0)
      .map((row) => row.id);
  }

  async sectionsSeen(room: TextRoom, ids: string[]): Promise<void> {
    await this.locked(this.saving, room, async (tx) => {
      const row = await tx.textDocument.findUnique({
        where: keyOf(room),
        select: { id: true, unsharedSectionIds: true },
      });
      const left = row?.unsharedSectionIds.filter((id) => !ids.includes(id));
      if (!row || left!.length === row.unsharedSectionIds.length) return;
      await tx.textDocument.update({
        where: { id: row.id },
        data: { unsharedSectionIds: left },
        select: { id: true },
      });
    });
  }

  closed(room: TextRoom): Promise<void> {
    return this.wiki.flush(room.projectId);
  }

  /**
   * Deletes the documents of records that are gone, and forgets who could
   * read the sections removed long ago. Resolves to the number of documents
   * deleted.
   */
  async sweep(now = new Date()): Promise<number> {
    let deleted = 0;
    const idle = { updatedAt: { lt: new Date(+now - SWEEP_AFTER_MS) } };
    for (let after: string | undefined; ;) {
      const rows = await this.prisma.textDocument.findMany({
        where: { ...idle, ...(after && { id: { gt: after } }) },
        select: { id: true, model: true, targetId: true },
        orderBy: { id: "asc" },
        take: SWEEP_BATCH,
      });
      if (!rows.length) break;
      after = rows.at(-1)!.id;
      for (const model of new Set(rows.map((row) => row.model))) {
        const ofModel = rows.filter((row) => row.model === model);
        const existing = await existingRecords(
          this.prisma,
          model as LedgerModel,
          ofModel.map((row) => row.targetId),
        );
        const { count } = await this.prisma.textDocument.deleteMany({
          where: {
            id: {
              in: ofModel
                .filter((row) => !existing.has(row.targetId))
                .map((row) => row.id),
            },
          },
        });
        deleted += count;
      }
    }
    await this.forgetRemovedSections(now);
    return deleted;
  }

  /**
   * Empties what is kept of sections removed more than 30 days ago, except
   * for a record with unsaved words, which can hold a section again. The rows
   * stay for a year, so that a section that comes back is still noticed.
   */
  private async forgetRemovedSections(now: Date): Promise<void> {
    const before = new Date(+now - REMOVED_SECTIONS_KEPT_MS);
    await this.prisma.removedSection.deleteMany({
      where: { removedAt: { lt: new Date(+now - REMOVED_SECTIONS_KNOWN_MS) } },
    });
    // Two worlds can have a section with one id, so the pages follow both.
    for (let after = { projectId: "", id: "" }; ;) {
      const rows = await this.prisma.removedSection.findMany({
        where: {
          OR: [
            { projectId: { gt: after.projectId } },
            { projectId: after.projectId, id: { gt: after.id } },
          ],
        },
        select: { projectId: true, id: true, model: true, recordId: true },
        orderBy: [{ projectId: "asc" }, { id: "asc" }],
        take: SWEEP_BATCH,
      });
      if (!rows.length) return;
      after = rows.at(-1)!;
      const gone: typeof rows = [];
      for (const model of new Set(rows.map((row) => row.model))) {
        const ofModel = rows.filter((row) => row.model === model);
        const existing = await existingRecords(
          this.prisma,
          model as LedgerModel,
          ofModel.map((row) => row.recordId),
        );
        for (const row of ofModel) {
          if (!existing.has(row.recordId)) gone.push(row);
        }
      }
      await this.prisma.removedSection.deleteMany({
        where: sectionsOf(gone),
      });
      const unsaved = await this.prisma.textDocument.findMany({
        where: {
          targetId: { in: rows.map((row) => row.recordId) },
          unsavedState: { not: null },
        },
        select: { targetId: true },
      });
      const kept = new Set(unsaved.map((row) => row.targetId));
      await this.prisma.removedSection.updateMany({
        where: {
          ...sectionsOf(rows.filter((row) => !kept.has(row.recordId))),
          removedAt: { lt: before },
          NOT: { grants: { equals: [] } },
        },
        data: { body: "", grants: [] },
      });
    }
  }

  // -------------------------------------------------------------------------
  // Keeping the stored document up to date with the record
  // -------------------------------------------------------------------------

  /**
   * The text's row, made first when there is none, with everything applied
   * that was written to the record's text outside its document. `live` is the
   * document as authors have it open here: what they typed and nobody saved
   * yet then keeps its place. The change is the same only for the same `live`,
   * so it reaches an open document once it is committed and never before.
   */
  private async upToDate(
    turns: DatabaseTurns,
    room: TextRoom,
    people: readonly string[],
    live?: Uint8Array,
  ): Promise<Row> {
    for (let tries = 0; tries < TRIES; tries++) {
      const [text, row] = await turns.take(() => this.peek(room));
      if (row && sameText(syncedOf(row), text)) return row;
      const written = await this.apply(turns, room, text, row, people, live);
      const stored = await this.locked(turns, room, async (tx) => {
        const [now, current] = await readBoth(tx, room);
        if (!now) throw new RoomGone();
        if (current?.version !== row?.version || !sameText(now, text)) {
          return null;
        }
        const { state, tables } = written;
        const data = {
          state,
          schemaVersion: COLLAB_SCHEMA_VERSION,
          ...syncedData(text),
        };
        if (current) {
          return tx.textDocument.update({
            where: { id: current.id },
            data: { ...data, version: { increment: 1 } },
            select: ROW,
          });
        }
        const { projectId, model, id: targetId, field } = room;
        return tx.textDocument.create({
          data: {
            ...data,
            projectId,
            model,
            targetId,
            field,
            epoch: randomUUID(),
            tables,
          },
          select: ROW,
        });
      });
      if (stored) return stored;
    }
    throw new TextBusy();
  }

  /** The record's text and its row, read without the lock. */
  private async peek(room: TextRoom): Promise<[RecordText, Row | null]> {
    const [text, row] = await readBoth(this.prisma, room);
    if (!text) throw new RoomGone();
    if (row) assertKnownSchema(row);
    return [text, row];
  }

  /**
   * The stored document with a text applied that was written outside it, or a
   * new document of the text. Throws TextTooComplex.
   */
  private async apply(
    turns: DatabaseTurns,
    room: TextRoom,
    text: RecordText,
    row: Row | null,
    people: readonly string[],
    live?: Uint8Array,
  ): Promise<{ state: Uint8Array<ArrayBuffer>; tables: boolean }> {
    const stored =
      row &&
      (await turns.take(() =>
        this.prisma.textDocument.findUnique({
          where: { id: row.id },
          select: { state: true },
        }),
      ));
    try {
      const { state, tables } = await this.markdown.convert(
        {
          kind: "write",
          written: sharedTextOf(room, text),
          tables: row?.tables,
          state: stored?.state ?? EMPTY_STATE,
          live: stored ? live : undefined,
        },
        people,
      );
      return { state: bytes(state!), tables };
    } catch (error) {
      throw outsideError(error);
    }
  }

  // -------------------------------------------------------------------------
  // Saving
  // -------------------------------------------------------------------------

  private async saveOpen(
    room: TextRoom,
    document: Doc,
    open: OpenDocument,
    live: Uint8Array,
    contributorIds: string[],
  ): Promise<Unsaved | null> {
    if (contributorIds.length) open.people = contributorIds;
    try {
      const saved = await this.commit(room, live, open, contributorIds);
      applyUpdate(document, saved.changes, SERVER_CHANGE);
      open.version = saved.version;
      open.base = saved.base;
      open.failures = 0;
      // What was typed during the save can need a repair of its own.
      this.repairIfPossible(room, document, REPAIR);
      return null;
    } catch (error) {
      if (error instanceof ForbiddenException) throw new RoomGone();
      if (error instanceof RoomGone) throw error;
      const unsaved = unsavedBecause(error);
      if (unsaved) {
        return this.keepAndTell(room, open, live, contributorIds, unsaved);
      }
      if (error instanceof RichTextError && error.reason === "damaged") {
        await this.startAgain(room, open, live);
        throw new RoomRestarted();
      }
      // Another release wrote content this one doesn't know, or the record's
      // own text can't be shared any more.
      if (error instanceof RichTextError || cannotMerge(error)) {
        await this.keep(this.saving, room, open, live, contributorIds);
        throw new RoomRestarted();
      }
      open.failures += 1;
      if (open.failures < FAILURES_BEFORE_TELLING) throw error;
      // When this fails too, the database is what fails, and the save is
      // tried again.
      return this.keepAndTell(room, open, live, contributorIds, CANT_BE_SAVED);
    }
  }

  private async keepAndTell(
    room: TextRoom,
    open: OpenDocument,
    live: Uint8Array,
    contributorIds: readonly string[],
    unsaved: Unsaved,
  ): Promise<Unsaved> {
    const kept = await this.keep(
      this.saving,
      room,
      open,
      live,
      contributorIds,
      unsaved,
    );
    if (!kept) throw new RoomRestarted();
    return unsaved;
  }

  /**
   * Merges the live state into a copy of the stored document, and writes the
   * text it stands for to the record together with the copy.
   */
  private async commit(
    room: TextRoom,
    live: Uint8Array,
    open: OpenDocument,
    contributorIds: string[],
  ): Promise<{ changes: Uint8Array; version: number; base: RecordText }> {
    for (let tries = 0; tries < TRIES; tries++) {
      await this.upToDate(this.saving, room, open.people, live);
      const row = await this.saving.take(() => findRow(this.prisma, room));
      if (!row) throw new RoomGone();
      assertKnownSchema(row);
      if (row.epoch !== open.epoch) throw new OtherEpoch();
      const base = row.version === open.version ? open.base : syncedOf(row);
      const merged = await this.merge(room, row, live, base, open.people);
      assertFits(merged.next, syncedOf(row));
      const earlier = [...open.separated];
      const separated = [...earlier, ...merged.separated];
      try {
        const version = await this.whenFree(() =>
          this.saving.take(async () =>
            this.ledger.transact(
              await this.actor(room, contributorIds),
              (tx, ledger) =>
                this.store(
                  tx,
                  ledger,
                  room,
                  row,
                  merged,
                  separated,
                  contributorIds,
                ),
              { waitForWorld: false },
            ),
          ),
        );
        for (const id of earlier) open.separated.delete(id);
        return { changes: merged.changes, version, base };
      } catch (error) {
        if (!(error instanceof Moved)) throw error;
      }
    }
    throw new TextBusy();
  }

  /**
   * Writes a merged document and its text, when nothing changed since they
   * were made from `row`. Throws Moved otherwise.
   */
  private async store(
    tx: Tx,
    ledger: LedgerWriter,
    room: TextRoom,
    row: RowWithStates,
    { state, next }: Merged,
    separated: readonly string[],
    contributorIds: readonly string[],
  ): Promise<number> {
    const { projectId, id: targetId, field } = room;
    const model: LedgerModel = room.model;
    const before = await ledger.capture(projectId, model, targetId, "update");
    const [text, current] = await readBoth(tx, room);
    if (!text || !current) throw new RoomGone();
    const synced = syncedOf(current);
    if (
      current.version !== row.version ||
      !sameText(text, synced) ||
      // A section elsewhere can have taken an id in between.
      (await newIdsForForeign(tx, room, next.sections)).length
    ) {
      throw new Moved();
    }

    if (!sameText(next, synced)) {
      await this.write(tx, room, next);
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model,
        targetId,
        before,
        sitting: {
          contributorUserIds: [...row.unsavedByIds, ...contributorIds],
        },
      });
    }
    if (canHaveSections(room)) {
      await reportUnshared(
        tx,
        { projectId, model: room.model, recordId: targetId },
        next.sections
          .filter(({ id }) => separated.includes(id))
          .map(({ id }) => ({ id, field })),
      );
    }
    const { version } = await tx.textDocument.update({
      where: { id: row.id },
      data: {
        state: bytes(state),
        schemaVersion: COLLAB_SCHEMA_VERSION,
        ...syncedData(next),
        ...NOTHING_UNSAVED,
        version: { increment: 1 },
      },
      select: { version: true },
    });
    return version;
  }

  /**
   * The stored document with the live one merged in and repaired, and the
   * text it holds. Throws RichTextError, with the reason "too-complex" when
   * the text could not be opened again.
   */
  private async merge(
    room: TextRoom,
    row: RowWithStates,
    live: Uint8Array,
    base: RecordText,
    people: readonly string[],
  ): Promise<Merged> {
    const task = {
      kind: "read" as const,
      states: [row.state, row.unsavedState, live].filter(
        (state) => state !== null,
      ),
      base: sharedTextOf(room, base),
      tables: row.tables,
      liveVector: encodeStateVectorFromUpdate(live),
    };
    const convert = (more: Pick<ReadTask, "newIds"> & Partial<ReadTask>) =>
      this.markdown.convert({ ...task, ...more }, people);
    let read = await convert({ newIds: [] });
    const newIds = read.sections.length
      ? await this.saving.take(() =>
          newIdsForForeign(this.prisma, room, read.sections),
        )
      : [];
    if (newIds.length) read = await convert({ newIds });

    // A section that comes back is written anew, and its Markdown can then
    // differ from what was removed though its words are the same. Written
    // back from what was removed, it is the same when nobody changed it.
    let { sections } = read;
    const removed = await this.returning(room, base, sections);
    if (removed.length) {
      const again = await convert({
        newIds,
        base: {
          text: [base.text, ...removed.map(({ id }) => sectionMarker(id))].join(
            "\n\n",
          ),
          sections: [...base.sections, ...removed],
        },
      });
      const ids = new Set(removed.map(({ id }) => id));
      const bodies = new Map(again.sections.map(({ id, body }) => [id, body]));
      sections = sections.map((section) =>
        ids.has(section.id)
          ? { ...section, body: bodies.get(section.id)! }
          : section,
      );
    }
    const { state, changes, text, separated } = read;
    return {
      state,
      changes,
      next: { text, sections: shownSections(text, sections) },
      separated: [...new Set([...separated, ...newIds.map(([, to]) => to)])],
    };
  }

  /** Those of the sections that were removed from the record, as they were. */
  private async returning(
    room: TextRoom,
    base: RecordText,
    sections: readonly TextSectionBody[],
  ): Promise<TextSectionBody[]> {
    if (!canHaveSections(room)) return [];
    const known = new Set(base.sections.map(({ id }) => id));
    const added = sections.map(({ id }) => id).filter((id) => !known.has(id));
    if (!added.length) return [];
    return this.saving.take(() =>
      this.prisma.removedSection.findMany({
        where: {
          id: { in: added },
          model: room.model,
          recordId: room.id,
          body: { not: "" },
        },
        select: { id: true, body: true },
        orderBy: { id: "asc" },
      }),
    );
  }

  /**
   * Writes the text and its sections to the record. The stored text can
   * differ from the document's, which has no marker of an unknown section
   * left after the next upToDate.
   */
  private async write(tx: Tx, room: TextRoom, next: RecordText): Promise<void> {
    const { projectId, model, id, field } = room;
    let texts: Record<string, string | null> = { [field]: next.text };
    if (canHaveSections(room)) {
      const saved = await saveSections(tx, this.config, {
        projectId,
        model: room.model,
        recordId: id,
        sent: texts,
        sections: next.sections.map((section) => ({ ...section, field })),
        writer: Visibility.all(),
        fromSharedText: true,
      });
      texts = saved.texts;
    }
    await writeRecordTexts(
      tx,
      model,
      id,
      Object.fromEntries(
        Object.entries(texts).map(([name, text]) => [name, text || null]),
      ),
    );
  }

  /** The person a save is recorded under: the last one who typed. */
  private async actor(
    room: TextRoom,
    contributorIds: readonly string[],
  ): Promise<AuditContext> {
    const writers = [...contributorIds];
    if (!writers.length) {
      const row = await this.prisma.textDocument.findUnique({
        where: keyOf(room),
        select: { unsavedByIds: true },
      });
      writers.push(...(row?.unsavedByIds ?? []));
    }
    const last = writers.at(-1);
    const user =
      last &&
      (await this.prisma.user.findUnique({
        where: { id: last },
        select: { id: true, username: true },
      }));
    if (user) return auditContextFromUser(user);
    const project = await this.prisma.project.findUnique({
      where: { id: room.projectId },
      select: { owner: { select: { id: true, username: true } } },
    });
    if (!project) throw new RoomGone();
    return auditContextFromUser(project.owner);
  }

  // -------------------------------------------------------------------------
  // Text that can't be saved
  // -------------------------------------------------------------------------

  /**
   * Stores the live state apart from the saved text, where readers don't see
   * it. The next save that fits holds it, unless the document has another
   * epoch by now: then it can't be merged and is kept only for recovery.
   * Without `unsaved`, a state that the saved one has all of is left out,
   * such as one whose save finished meanwhile. Resolves to whether the state
   * can still be saved.
   */
  private keep(
    turns: DatabaseTurns | null,
    room: TextRoom,
    open: OpenDocument,
    live: Uint8Array,
    contributorIds: readonly string[],
    unsaved?: Unsaved,
  ): Promise<boolean> {
    return this.locked(turns, room, async (tx) => {
      const row = await findRow(tx, room);
      if (!row) throw new RoomGone();
      if (row.epoch !== open.epoch) {
        await this.keepDamaged(tx, row.id, [live]);
        return false;
      }
      if (!unsaved && holdsAllOf(row.state, live)) return true;
      const { version } = await tx.textDocument.update({
        where: { id: row.id },
        data: {
          unsavedState: joined([row.unsavedState, live]),
          unsavedByIds: [...new Set([...row.unsavedByIds, ...contributorIds])],
          ...(unsaved && {
            unsavedReason: unsaved.reason,
            unsavedMessage: unsaved.message,
          }),
          version: { increment: 1 },
        },
        select: { version: true },
      });
      // The saved text is the same, so the open document still has all of it.
      if (open.version === row.version) open.version = version;
      return true;
    });
  }

  /** Keeps states for recovery, and drops older ones when they are too many. */
  private async keepDamaged(
    tx: Tx,
    rowId: string,
    states: (Uint8Array | null)[],
  ): Promise<void> {
    const { damagedState } = await tx.textDocument.findUniqueOrThrow({
      where: { id: rowId },
      select: { damagedState: true },
    });
    const all = joined([damagedState, ...states]);
    await tx.textDocument.update({
      where: { id: rowId },
      data: {
        damagedState:
          all && all.byteLength > DAMAGED_BYTES ? joined(states) : all,
      },
      select: { id: true },
    });
  }

  /**
   * Starts a new document from the saved text, because the live one can't be
   * repaired. The live state is kept for recovery.
   */
  private async startAgain(
    room: TextRoom,
    open: OpenDocument,
    live: Uint8Array,
  ): Promise<void> {
    for (let tries = 0; tries < TRIES; tries++) {
      const [text, row] = await this.saving.take(() => this.peek(room));
      if (!row) throw new RoomGone();
      // Another process with the same document may have started again. While
      // the saved text is too complex, no document is opened (see open).
      const started =
        row.epoch === open.epoch
          ? await this.apply(this.saving, room, text, null, open.people).catch(
              (error) => {
                if (error instanceof TextTooComplex) return null;
                throw error;
              },
            )
          : null;
      const done = await this.locked(this.saving, room, async (tx) => {
        const saved = await readRecordText(tx, room);
        const current = await findRow(tx, room);
        if (!saved || !current) throw new RoomGone();
        if (current.version !== row.version || !sameText(saved, text)) {
          return false;
        }
        await this.keepDamaged(tx, row.id, [
          started && current.unsavedState,
          live,
        ]);
        if (!started) return true;
        await tx.textDocument.update({
          where: { id: row.id },
          data: {
            epoch: randomUUID(),
            schemaVersion: COLLAB_SCHEMA_VERSION,
            ...started,
            ...syncedData(saved),
            ...NOTHING_UNSAVED,
            version: { increment: 1 },
          },
          select: { id: true },
        });
        return true;
      });
      if (done) return;
    }
    throw new TextBusy();
  }

  // -------------------------------------------------------------------------
  // Taking a record's lock
  // -------------------------------------------------------------------------

  /** Runs a transaction that holds the lock of the text's record. */
  private locked<T>(
    turns: DatabaseTurns | null,
    room: TextRoom,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    const run = () =>
      this.prisma.$transaction(async (tx) => {
        await lockRoom(tx, room);
        return work(tx);
      }, TRANSACTION);
    return this.whenFree(() => (turns ? turns.take(run) : run()));
  }

  /**
   * Runs `run` again after a pause while a large change holds the text's
   * world, as every write does (see whenWorldIsFree). `run` takes its turn at
   * the database itself: waiting with the turn would hold up the texts of
   * other worlds.
   */
  private async whenFree<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await whenWorldIsFree(run, this.ledger.worldWaitMs);
    } catch (error) {
      throw error instanceof WorldBusy ? new TextBusy() : error;
    }
  }

  // -------------------------------------------------------------------------
  // The open document
  // -------------------------------------------------------------------------

  /** Runs saves and refreshes of one document one after another. */
  private inTurn<T>(
    document: Doc,
    run: (open: OpenDocument) => Promise<T>,
  ): Promise<T> {
    const open = this.openOf(document);
    const result = open.turn.then(() => run(open));
    open.turn = result.catch(() => undefined);
    return result;
  }

  private openOf(document: Doc): OpenDocument {
    const open = this.documents.get(document);
    if (!open) throw new Error("The document wasn't loaded");
    return open;
  }

  /**
   * Makes the live document valid again after a merge. Leaves one that can't
   * be repaired to the next save.
   */
  private repairIfPossible(
    room: TextRoom,
    document: Doc,
    origin: object,
  ): void {
    try {
      const { separated } = repairSharedDocument(
        document.getXmlFragment(COLLAB_FRAGMENT),
        schemaOf(room),
        origin,
      );
      const open = this.documents.get(document);
      for (const { id } of separated) open?.separated.add(id);
    } catch (error) {
      if (!(error instanceof RichTextError)) throw error;
    }
  }
}

/** What a save stores: the merged document and its text. */
type Merged = Omit<ReadResult, "text" | "sections"> & { next: RecordText };

type LedgerWriter = Parameters<
  Parameters<AuditLedgerService["transact"]>[1]
>[1];

const NOTHING_UNSAVED = {
  unsavedState: null,
  unsavedByIds: [],
  unsavedReason: null,
  unsavedMessage: null,
};

/** For a save that keeps failing for a reason that has no words of its own. */
const CANT_BE_SAVED: Unsaved = {
  reason: "refused",
  message:
    "This text can't be saved right now. Your changes are kept, and the next change tries again.",
};

/** The text or its row changed between a conversion and storing its result. */
class Moved extends Error {}

/** The stored document was started again since this one was loaded. */
class OtherEpoch extends Error {}

/** Whether the stored document can't take what an open one holds, for now. */
function cannotMerge(error: unknown): boolean {
  return (
    error instanceof OtherEpoch ||
    error instanceof TextFromLaterRelease ||
    error instanceof TextTooComplex
  );
}

/** The text can't be saved because it is longer than the API accepts. */
class TooLong extends Error {
  constructor(what: string, limit: number) {
    super(`${what} can have at most ${limit.toLocaleString("en")} characters.`);
  }
}

function assertKnownSchema({ schemaVersion }: Row): void {
  if (schemaVersion > COLLAB_SCHEMA_VERSION) throw new TextFromLaterRelease();
}

function keyOf({ model, id, field }: TextRoom) {
  return { model_targetId_field: { model, targetId: id, field } };
}

function findRow(db: Tx, room: TextRoom): Promise<RowWithStates | null> {
  return db.textDocument.findUnique({ where: keyOf(room), select: STATES });
}

/** The record's text, null when it is gone, and the row of its document. */
async function readBoth(
  db: Tx,
  room: TextRoom,
): Promise<[RecordText | null, Row | null]> {
  const text = await readRecordText(db, room);
  return [
    text,
    await db.textDocument.findUnique({ where: keyOf(room), select: ROW }),
  ];
}

function schemaOf(room: TextRoom) {
  return sharedSchema(canHaveSections(room));
}

/** Why the row's unsaved changes aren't saved, as their authors were told. */
function unsavedOf({ unsavedReason, unsavedMessage }: RowWithStates): Unsaved {
  return {
    // Written only by keep.
    reason: (unsavedReason as Unsaved["reason"] | null) ?? "refused",
    message: unsavedMessage ?? "This text has changes that aren't saved yet.",
  };
}

function lockRoom(tx: Tx, { projectId, model, id }: TextRoom): Promise<void> {
  return lockRecord(tx, { projectId, model, targetId: id });
}

function syncedOf({ syncedText, syncedSections }: Row): RecordText {
  // Written only by syncedData.
  const sections = syncedSections as unknown as TextSectionBody[];
  return { text: syncedText, sections };
}

function syncedData({ text, sections }: RecordText) {
  return {
    syncedText: text,
    syncedSections: sections as unknown as Prisma.InputJsonArray,
  };
}

/** The text as MarkdownThread takes it. */
function sharedTextOf(
  room: TextRoom,
  { text, sections }: RecordText,
): SharedText {
  return { text, sections: canHaveSections(room) ? sections : null };
}

/** Yjs' updates as Prisma takes them. */
function bytes(update: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(update);
}

/** Whether applying `other` to a document of `state` would change nothing. */
function holdsAllOf(state: Uint8Array, other: Uint8Array): boolean {
  const document = new Doc();
  applyUpdate(document, state);
  let changed = false;
  document.on("update", () => (changed = true));
  applyUpdate(document, other);
  document.destroy();
  return !changed;
}

function joined(states: (Uint8Array | null)[]): Uint8Array<ArrayBuffer> | null {
  const present = states.filter((state) => state !== null);
  return present.length ? bytes(mergeUpdates(present)) : null;
}

/** An error of a text that something other than the open document wrote. */
function outsideError(error: unknown): unknown {
  if (error instanceof MarkdownBusy) return new TextBusy();
  return error instanceof RichTextError && error.reason === "too-complex"
    ? new TextTooComplex()
    : error;
}

/** Why the text can't be saved as it is; null for every other error. */
function unsavedBecause(error: unknown): Unsaved | null {
  const { message } = error as Error;
  if (error instanceof TooLong) return { reason: "too_long", message };
  if (error instanceof BadRequestException)
    return { reason: "refused", message };
  return error instanceof RichTextError && error.reason === "too-complex"
    ? { reason: "too_complex", message }
    : null;
}

/** A text already over the limit can still be saved unless it grows. */
function assertFits(next: RecordText, stored: RecordText): void {
  const before = new Map(stored.sections.map(({ id, body }) => [id, body]));
  if (next.text.length > Math.max(PROSE_MAX, stored.text.length)) {
    throw new TooLong("A text", PROSE_MAX);
  }
  const limit = SECTION_LIMITS.bodyLength;
  for (const { id, body } of next.sections) {
    if (body.length > Math.max(limit, before.get(id)?.length ?? 0)) {
      throw new TooLong("A secret section", limit);
    }
  }
}

/** Matches these removed sections. A record's id is in one world only. */
const sectionsOf = (
  rows: readonly { id: string; recordId: string }[],
): Prisma.RemovedSectionWhereInput => ({
  id: { in: rows.map(({ id }) => id) },
  recordId: { in: rows.map(({ recordId }) => recordId) },
});

/**
 * New ids for the document's sections whose id stands for a section of
 * another record or another text, or can't be stored: they were pasted from
 * there. Under its old id such a section would take the other's place, or be
 * refused. A section removed from another record counts too, because it can
 * come back there. Nobody is given access to the new ones.
 */
async function newIdsForForeign(
  db: Tx,
  room: TextRoom,
  sections: readonly TextSectionBody[],
): Promise<[id: string, newId: string][]> {
  if (!canHaveSections(room) || !sections.length) return [];
  const rows = await db.textSection.findMany({
    where: { id: { in: sections.map(({ id }) => id) } },
    select: { id: true, field: true, entityId: true, loreArticleId: true },
  });
  const removed = await db.removedSection.findMany({
    where: {
      id: { in: sections.map(({ id }) => id) },
      NOT: { model: room.model, recordId: room.id },
    },
    select: { id: true },
  });
  const removedElsewhere = new Set(removed.map(({ id }) => id));
  const rowOf = new Map(rows.map((row) => [row.id, row]));
  const marked = await markersByField(db, room);
  const isOwn = (id: string) => {
    if (!CLIENT_ID_PATTERN.test(id)) return false;
    const row = rowOf.get(id);
    if (!row) return !removedElsewhere.has(id);
    if (row[SECTION_SOURCE[room.model]] !== room.id) return false;
    return row.field === room.field || !marked.get(row.field)?.has(id);
  };
  return sections
    .filter(({ id }) => !isOwn(id))
    .map(({ id }) => [id, newSectionId()]);
}
