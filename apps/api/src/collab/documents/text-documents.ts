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
import { PROSE_MAX } from "../../common/prose-limits";
import { AppConfig } from "../../config/app.config";
import { PrismaService } from "../../prisma/prisma.service";
import { SECTION_SOURCE } from "../../sections/section-reads";
import { saveSections } from "../../sections/section-writes";
import { WikiRevalidationService } from "../../wiki-revalidation/wiki-revalidation.service";
import { Visibility } from "../../world-access/visibility";
import type { TextRoom } from "../room";
import {
  RoomDocuments,
  RoomGone,
  RoomRestarted,
  type SaveResult,
  SERVER_CHANGE,
  TextFromLaterRelease,
  TextTooComplex,
  type Unsaved,
} from "../room-documents";
import { MarkdownThread } from "./markdown-thread";
import {
  type ReadResult,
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

type Tx = Prisma.TransactionClient;

const TRANSACTION = { maxWait: 10_000, timeout: 30_000 };

/** A repair that isn't part of a save, so it must start one. */
const REPAIR = { source: "local" } as const;

/** What the sweep leaves alone, because a room may have it open. */
const SWEEP_AFTER_MS = 24 * 60 * 60 * 1000;
const SWEEP_BATCH = 500;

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

type Row = Prisma.TextDocumentGetPayload<{ select: typeof ROW }>;
type FullRow = Prisma.TextDocumentGetPayload<object>;

/** What this process keeps about a document that is open in it. */
interface OpenDocument {
  epoch: string;
  /** The row's version that the document has everything of. */
  version: number;
  /** The text that blocks nobody changed are written back from. */
  base: RecordText;
  /** Sections with a new id that authors were not told about yet. */
  separated: Set<string>;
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
 * and `reconcile` applies that difference to the stored document. Every load,
 * save, and refresh does this first, under the record's lock, which is how
 * forms, MCP, undo, renames, and a release without this table reach a room,
 * and why a room never overwrites them.
 */
@Injectable()
export class TextDocuments extends RoomDocuments {
  private readonly documents = new WeakMap<Doc, OpenDocument>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: AuditLedgerService,
    private readonly markdown: MarkdownThread,
    private readonly wiki: WikiRevalidationService,
    private readonly config: AppConfig,
  ) {
    super();
  }

  async open(room: TextRoom): Promise<string> {
    return (await this.upToDate(room)).epoch;
  }

  async load(
    room: TextRoom,
    document: Doc,
  ): Promise<{ epoch: string; stored: boolean }> {
    await this.upToDate(room);
    const row = await findRow(this.prisma, room);
    if (!row) throw new RoomGone();
    assertKnownSchema(row);
    applyUpdate(document, row.state, SERVER_CHANGE);
    if (row.unsavedState) {
      applyUpdate(document, row.unsavedState, SERVER_CHANGE);
    }
    this.documents.set(document, {
      epoch: row.epoch,
      version: row.version,
      base: syncedOf(row),
      separated: new Set(),
      turn: Promise.resolve(),
    });
    this.repairIfPossible(room, document, REPAIR);
    return { epoch: row.epoch, stored: row.unsavedState === null };
  }

  save(
    room: TextRoom,
    document: Doc,
    contributorIds: string[],
  ): Promise<SaveResult> {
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
      let row: Row;
      try {
        row = await this.upToDate(room, encodeStateAsUpdate(document));
      } catch (error) {
        if (!cannotMerge(error)) throw error;
        await this.keep(room, open, encodeStateAsUpdate(document), []);
        throw new RoomRestarted();
      }
      if (row.epoch !== open.epoch) {
        await this.keep(room, open, encodeStateAsUpdate(document), []);
        throw new RoomRestarted();
      }
      if (row.version === open.version) return;
      const stored = await findRow(this.prisma, room);
      // A row of another epoch is found by the next refresh.
      if (stored?.epoch !== open.epoch) return;
      applyUpdate(document, stored.state, SERVER_CHANGE);
      open.version = stored.version;
      open.base = syncedOf(stored);
      this.repairIfPossible(room, document, REPAIR);
    });
  }

  async closed(room: TextRoom): Promise<void> {
    try {
      await this.deleteRemovedSections(room);
    } finally {
      await this.wiki.flush(room.projectId);
    }
  }

  /**
   * Deletes the documents of records that are gone, and the sections that a
   * room could not delete when it closed, such as after a crash. Resolves to
   * the number of documents deleted.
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
    const unfinished = await this.prisma.textDocument.findMany({
      where: { ...idle, removedSectionIds: { isEmpty: false } },
      select: { projectId: true, model: true, targetId: true, field: true },
    });
    for (const { targetId, ...text } of unfinished) {
      await this.deleteRemovedSections({ ...text, id: targetId } as TextRoom);
    }
    return deleted;
  }

  // -------------------------------------------------------------------------
  // Keeping the stored document up to date with the record
  // -------------------------------------------------------------------------

  /**
   * The text's row, made or brought up to date first when it has to be (see
   * reconcile for `live`).
   */
  private async upToDate(room: TextRoom, live?: Uint8Array): Promise<Row> {
    const [text, row] = await this.peek(room);
    if (row && sameText(syncedOf(row), text)) return row;
    await this.parse(room, text, row?.tables);
    return this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, room);
      const current = await this.reconcile(tx, room, live);
      if (!current) throw new RoomGone();
      return current;
    }, TRANSACTION);
  }

  /** The record's text and its row, read without the lock. */
  private async peek(room: TextRoom): Promise<[RecordText, Row | null]> {
    const text = await readRecordText(this.prisma, room);
    if (!text) throw new RoomGone();
    const row = await this.prisma.textDocument.findUnique({
      where: keyOf(room),
      select: ROW,
    });
    if (row) assertKnownSchema(row);
    return [text, row];
  }

  /**
   * Applies to the stored document what was written to the record's text
   * outside it, or makes the document. `live` is the document as authors have
   * it open here: what they typed and nobody saved yet then keeps its place.
   * The change is the same only for the same `live`, so it reaches a document
   * once it is committed and never before. The caller holds the record's
   * lock. Resolves to null when the record is gone.
   */
  private async reconcile(
    tx: Tx,
    room: TextRoom,
    live?: Uint8Array,
  ): Promise<FullRow | null> {
    const text = await readRecordText(tx, room);
    if (!text) return null;
    const row = await findRow(tx, room);
    if (row) {
      assertKnownSchema(row);
      if (sameText(syncedOf(row), text)) return row;
    }
    const written = await this.apply(room, text, row, live);
    const data = {
      state: written.state,
      schemaVersion: COLLAB_SCHEMA_VERSION,
      ...syncedData(text),
    };
    if (row) {
      return tx.textDocument.update({
        where: { id: row.id },
        data: { ...data, version: { increment: 1 } },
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
        tables: written.tables,
      },
    });
  }

  /**
   * Parses a text before the caller takes the lock, under which `apply` then
   * finds it parsed. Throws TextTooComplex.
   */
  private async parse(
    room: TextRoom,
    text: RecordText,
    tables: boolean | undefined,
  ): Promise<void> {
    try {
      const written = sharedTextOf(room, text);
      await this.markdown.convert({ kind: "write", written, tables });
    } catch (error) {
      throw outsideError(error);
    }
  }

  /**
   * The stored document with a text applied that was written outside it, or a
   * new document of the text. Throws TextTooComplex.
   */
  private async apply(
    room: TextRoom,
    text: RecordText,
    stored: Pick<FullRow, "state" | "tables"> | null,
    live?: Uint8Array,
  ): Promise<{ state: Uint8Array<ArrayBuffer>; tables: boolean }> {
    try {
      const { state, tables } = await this.markdown.convert({
        kind: "write",
        written: sharedTextOf(room, text),
        tables: stored?.tables,
        state: stored?.state ?? EMPTY_STATE,
        live: stored ? live : undefined,
      });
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
  ): Promise<SaveResult> {
    try {
      const saved = await this.commit(room, live, open, contributorIds);
      applyUpdate(document, saved.changes, SERVER_CHANGE);
      open.version = saved.version;
      open.base = saved.base;
      const separated = [...new Set([...open.separated, ...saved.separated])];
      open.separated.clear();
      // What was typed during the save can need a repair of its own.
      this.repairIfPossible(room, document, REPAIR);
      return { unsaved: null, separated };
    } catch (error) {
      if (error instanceof ForbiddenException) throw new RoomGone();
      const unsaved = unsavedBecause(error);
      if (unsaved) {
        const kept = await this.keep(room, open, live, contributorIds);
        if (kept) return { unsaved, separated: [] };
        throw new RoomRestarted();
      }
      if (error instanceof RichTextError) {
        await this.startAgain(room, open, live);
        throw new RoomRestarted();
      }
      if (cannotMerge(error)) {
        await this.keep(room, open, live, contributorIds);
        throw new RoomRestarted();
      }
      throw error;
    }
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
  ): Promise<{
    changes: Uint8Array;
    version: number;
    base: RecordText;
    separated: string[];
  }> {
    const { projectId, id, field } = room;
    const model: LedgerModel = room.model;
    const baseOf = (row: Row) =>
      row.version === open.version ? open.base : syncedOf(row);
    // Converting a long text can take seconds, so it is done before taking
    // the lock, and again under it when the row changed in between.
    await this.upToDate(room, live);
    const early = await findRow(this.prisma, room);
    if (!early) throw new RoomGone();
    assertKnownSchema(early);
    if (early.epoch !== open.epoch) throw new OtherEpoch();
    const merged = await this.merge(
      this.prisma,
      room,
      early,
      live,
      baseOf(early),
    );
    const audit = await this.actor(room, contributorIds);
    return this.ledger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(projectId, model, id, "update");
      const row = await this.reconcile(tx, room, live);
      if (!row) throw new RoomGone();
      if (row.epoch !== open.epoch) throw new OtherEpoch();
      const synced = syncedOf(row);
      const base = baseOf(row);
      // In between, another process can also have stored changes that it
      // couldn't save, or a section elsewhere can have taken an id.
      const isCurrent =
        row.version === early.version &&
        sameBytes(row.unsavedState, early.unsavedState) &&
        !(await newIdsForForeign(tx, room, merged.next.sections)).length;
      const { state, next, changes, separated } = isCurrent
        ? merged
        : await this.merge(tx, room, row, live, base);
      assertFits(next, synced);

      if (!sameText(next, synced)) {
        await this.write(tx, room, next);
        await ledger.record({
          projectId,
          operation: "UPDATE",
          model,
          targetId: id,
          before,
          sitting: {
            contributorUserIds: [...row.unsavedByIds, ...contributorIds],
          },
        });
      }
      const present = new Set(next.sections.map((section) => section.id));
      const removed = synced.sections
        .map((section) => section.id)
        .filter((sectionId) => !present.has(sectionId));
      const removedSectionIds = [
        ...new Set([...row.removedSectionIds, ...removed]),
      ].filter((sectionId) => !present.has(sectionId));
      const { version } = await tx.textDocument.update({
        where: { model_targetId_field: { model, targetId: id, field } },
        data: {
          state: bytes(state),
          schemaVersion: COLLAB_SCHEMA_VERSION,
          ...syncedData(next),
          removedSectionIds,
          ...(removed.length && { removedById: audit.id }),
          unsavedState: null,
          unsavedByIds: [],
          version: { increment: 1 },
        },
        select: { version: true },
      });
      return { changes, version, base, separated };
    });
  }

  /**
   * The stored document with the live one merged in and repaired, and the
   * text it holds. Throws RichTextError, with the reason "too-complex" when
   * the text could not be opened again.
   */
  private async merge(
    db: Tx,
    room: TextRoom,
    row: FullRow,
    live: Uint8Array,
    base: RecordText,
  ): Promise<Omit<ReadResult, "text" | "sections"> & { next: RecordText }> {
    const task = {
      kind: "read" as const,
      states: [row.state, row.unsavedState, live].filter(
        (state) => state !== null,
      ),
      base: sharedTextOf(room, base),
      tables: row.tables,
      liveVector: encodeStateVectorFromUpdate(live),
    };
    let read = await this.markdown.convert({ ...task, newIds: [] });
    const newIds = await newIdsForForeign(db, room, read.sections);
    if (newIds.length) read = await this.markdown.convert({ ...task, newIds });
    const { state, changes, text, sections, separated } = read;
    return {
      state,
      changes,
      next: { text, sections: shownSections(text, sections) },
      separated: [...new Set([...separated, ...newIds.map(([, to]) => to)])],
    };
  }

  /**
   * Writes the text and its sections to the record. The stored text can
   * differ from the document's, which has no marker of an unknown section
   * left after the next reconcile.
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
        keepRemovedRows: true,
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
   * Resolves to whether it can still be saved.
   */
  private keep(
    room: TextRoom,
    open: OpenDocument,
    live: Uint8Array,
    contributorIds: readonly string[],
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, room);
      const row = await findRow(tx, room);
      if (!row) throw new RoomGone();
      const mergeable = row.epoch === open.epoch;
      await tx.textDocument.update({
        where: { id: row.id },
        data: mergeable
          ? {
              unsavedState: joined(row.unsavedState, live),
              unsavedByIds: [
                ...new Set([...row.unsavedByIds, ...contributorIds]),
              ],
            }
          : { damagedState: joined(row.damagedState, live) },
      });
      return mergeable;
    }, TRANSACTION);
  }

  /**
   * Starts a new document from the saved text, because the live one can't be
   * read or repaired. The live state is kept for recovery.
   */
  private async startAgain(
    room: TextRoom,
    open: OpenDocument,
    live: Uint8Array,
  ): Promise<void> {
    const [text] = await this.peek(room);
    await this.parse(room, text, undefined);
    await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, room);
      const row = await findRow(tx, room);
      const saved = await readRecordText(tx, room);
      if (!row || !saved) throw new RoomGone();
      const damagedState = joined(
        joined(row.damagedState, row.unsavedState),
        live,
      );
      if (row.epoch !== open.epoch) {
        // Another process with the same document already started again.
        await tx.textDocument.update({
          where: { id: row.id },
          data: { damagedState },
        });
        return;
      }
      const started = await this.apply(room, saved, null);
      await tx.textDocument.update({
        where: { id: row.id },
        data: {
          epoch: randomUUID(),
          schemaVersion: COLLAB_SCHEMA_VERSION,
          ...started,
          ...syncedData(saved),
          unsavedState: null,
          unsavedByIds: [],
          damagedState,
          version: { increment: 1 },
        },
      });
    }, TRANSACTION);
  }

  // -------------------------------------------------------------------------
  // Sections removed from an open text
  // -------------------------------------------------------------------------

  /**
   * Deletes the sections that authors removed from the text and nobody put
   * back. Those of a read-only world stay until the sweep finds it writable;
   * nobody sees them meanwhile.
   */
  private async deleteRemovedSections(room: TextRoom): Promise<void> {
    const pending = await this.prisma.textDocument.findUnique({
      where: keyOf(room),
      select: { removedSectionIds: true, removedById: true },
    });
    if (!pending?.removedSectionIds.length || !canHaveSections(room)) return;
    const { projectId, model, id } = room;
    const audit = await this.actor(
      room,
      pending.removedById ? [pending.removedById] : [],
    );
    try {
      await this.ledger.transact(audit, async (tx, ledger) => {
        const before = await ledger.capture(projectId, model, id, "update");
        const row = await findRow(tx, room);
        if (!row) return;
        const marked = [...(await markersByField(tx, room)).values()];
        const gone = row.removedSectionIds.filter(
          (sectionId) => !marked.some((ids) => ids.has(sectionId)),
        );
        const { count } = await tx.textSection.deleteMany({
          where: { id: { in: gone }, [SECTION_SOURCE[model]]: id },
        });
        await tx.textDocument.update({
          where: { id: row.id },
          data: { removedSectionIds: [], removedById: null },
        });
        if (!count) return;
        await ledger.record({
          projectId,
          operation: "UPDATE",
          model,
          targetId: id,
          before,
          sitting: { contributorUserIds: [] },
        });
      });
    } catch (error) {
      if (!(error instanceof ForbiddenException)) throw error;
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
    const open = this.documents.get(document);
    if (!open) return Promise.reject(new Error("The document wasn't loaded"));
    const result = open.turn.then(() => run(open));
    open.turn = result.catch(() => undefined);
    return result;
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
        sharedSchema(canHaveSections(room)),
        origin,
      );
      const open = this.documents.get(document);
      for (const { id } of separated) open?.separated.add(id);
    } catch (error) {
      if (!(error instanceof RichTextError)) throw error;
    }
  }
}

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

function findRow(db: Tx, room: TextRoom): Promise<FullRow | null> {
  return db.textDocument.findUnique({ where: keyOf(room) });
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

function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  return a && b ? Buffer.compare(a, b) === 0 : a === b;
}

function joined(
  kept: Uint8Array | null,
  added: Uint8Array | null,
): Uint8Array<ArrayBuffer> | null {
  const states = [kept, added].filter((state) => state !== null);
  return states.length ? bytes(mergeUpdates(states)) : null;
}

/** An error of a text that something other than the open document wrote. */
function outsideError(error: unknown): unknown {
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

/**
 * New ids for the document's sections whose id stands for a section of
 * another record or another text, or can't be stored: they were pasted from
 * there. Under its old id such a section would take the other's place, or be
 * refused. Nobody is given access to the new ones.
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
  const rowOf = new Map(rows.map((row) => [row.id, row]));
  const marked = await markersByField(db, room);
  const isOwn = (id: string) => {
    if (!CLIENT_ID_PATTERN.test(id)) return false;
    const row = rowOf.get(id);
    if (!row) return true;
    if (row[SECTION_SOURCE[room.model]] !== room.id) return false;
    return row.field === room.field || !marked.get(row.field)?.has(id);
  };
  return sections
    .filter(({ id }) => !isOwn(id))
    .map(({ id }) => [id, newSectionId()]);
}
