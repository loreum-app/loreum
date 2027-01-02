import { calendarSelect, statusCalendarOf } from "../timeline/era-calendar";
import {
  brokenPeriods,
  newlyBroken,
  placeDatesAgain,
  type RewrittenDate,
} from "../timeline/calendar-dates";
import { placesDatesAgain } from "../timeline/calendar-change";
import { lockCalendar } from "../timeline/calendar-lock";
import { DATE_LABELS, emptyDatesOfRemoved } from "./written-dates";
import { AsyncLocalStorage } from "node:async_hooks";
import {
  PURGE_IMAGE_CACHE_EVENT,
  type PurgeImageCache,
} from "../images/edge-cache-purger";
import type { StoryCutoff } from "../projects/story-cutoff";
import { changesWhatIsHidden } from "../world-access/hidden-set-reads";
import { findReveals, type WrittenEntry } from "../world-access/reveals";
import {
  WORLD_RECORD_REVEALED_EVENT,
  type WorldRecordRevealed,
} from "../notifications/world-activity";
import { visiblePictureIds } from "../images/image-visibility";
import { picturesWithChangedUses } from "../images/picture-uses";
import {
  loadHiddenForReader,
  MAX_CACHE_AGE_MS,
  PUBLIC_READER,
  Visibility,
} from "../world-access/visibility";
import { VisibilityVersions } from "../world-access/visibility-versions";
import {
  isPlayerEditableChange,
  PLAYER_SNAPSHOT_KEYS,
  PLAYER_UNDO_REFUSED,
} from "../world-access/player-edits";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, type LedgerEntry } from "../../generated/prisma/client";
import type { WorldViewer } from "../world-access/world-viewer";
import {
  WORLD_ACTIVITY_EVENT,
  type WorldActivity,
} from "../notifications/world-activity";
import { PrismaService } from "../prisma/prisma.service";
import { CommittedReads } from "../prisma/committed-reads";
import { omit } from "../common/utils/omit";
import {
  shouldRerunTransaction,
  whenWorldIsFree,
  WorldBusy,
} from "../common/database-conflicts";
import { EntitlementsService } from "../billing/entitlements.service";
import { WikiRevalidationService } from "../wiki-revalidation/wiki-revalidation.service";
import { actorImportId, actorUserId, AuditContext } from "./audit.types";
import {
  type FoldedImport,
  foldedImports,
  withImports,
} from "./folded-imports";
import type {
  FieldDefinition,
  HistoryEntry,
  HistoryPerson,
  HistoryText,
  RelationshipMeaning,
  UndoPreview,
} from "@loreum/types";
import { readFieldSchema } from "../entity-field-schemas/field-schema";
import { recordFormerSlug } from "../entities/entity-slugs";
import { loadStatusCalendar } from "../entities/entity-statuses";
import {
  relationshipInclude,
  relationshipPeriod,
} from "../relationships/relationship-view";
import {
  assertUndoKeepsSpecies,
  characterFields,
  type SpeciesBeforeUndo,
} from "../entities/species-link";
import {
  firstOverlapping,
  lockRelationshipPairs,
} from "../relationships/relationship-writes";
import {
  DescribableEntry,
  DescribeContext,
  describeEntry,
  formatSources,
  EntryDescription,
  entityRefValues,
} from "./describe-entry";
import { meaningText, referenceKey } from "@loreum/references";
import {
  isPrefixSafeTypeName,
  isReferenceSafeName,
  PREFIX_SAFE_TYPE_NAME_MESSAGE,
  referenceSafeNameMessage,
} from "../references/name-rules";
import {
  isRenameableModel,
  interpret,
  isSourceModel,
  loadPrefixes,
  type ProjectPrefixes,
  reindexSource,
  reindexSources,
  RenameableModel,
  SourceModel,
} from "../references/reference-index";
import {
  applyRewrites,
  nameOf,
  planRenameRewrites,
  Rename,
  SourceRecord,
} from "../references/reference-rewrite";
import {
  captureRecord,
  captureRecords,
  deleteCreated,
  addedKeys,
  mergeColumns,
  differsOnlyInText,
  emptyRestore,
  existingRecords,
  isOutlineModel,
  grantsOfDeleted,
  hasPartialViews,
  LedgerModel,
  legacyMembershipSet,
  captureEntitiesDeletedWith,
  lockRecord,
  lockRecords,
  lockRenames,
  mayDifferOnlyInText,
  mergeRows,
  RecordSnapshot,
  recordsSharedAgain,
  lockWorld,
  lockWorldForRestore,
  restoreDeleted,
  restoreOutline,
  restoreTexts,
  restoreUpdated,
  sameView,
  sectionsReplaced,
  stateBefore,
  stopSharing,
  Table,
  type StoredRestore,
  type TableRows,
  shareWorld,
  Tx,
  withUnshared,
  updateViews,
  viewOf,
} from "./record-snapshot";
import { RecordChanges } from "./record-changes";
import {
  alsoReplaced,
  hasAllRows,
  IS_OF_RETURNED_RELEASE,
  markHistoryIncomplete,
  NEWEST_VERSION,
  type ReplacedRows,
  rowsOfChange,
  rowsOfUndo,
  type StoredRows,
  UNKNOWN_ROWS,
} from "./history-rows";
import { entryData, json, restoreDataFor, storedBefore } from "./entry-data";
import { historyMark } from "./restore-plan";
import { type RestoreToWrite, writeRestore } from "./restore-writer";
import {
  assertUndoFits,
  importOf,
  type ImportRef,
  type Reach,
  reachOf,
  undoneMoments,
} from "./world-moments";
import { isComparable, leftDigest } from "./left-rows";
import { assertNotPaused, stopStatementsAfter } from "./world-pause";
import {
  type GainedReading,
  gainedReadings,
} from "../world-access/gained-readings";
import { canHaveSittings, isOpenSitting, removesMostOfAText } from "./sittings";
import { textsOfVersion } from "./version-texts";
import { batchSizes, inBatches, inRewriteBatches } from "../prisma/batches";
import {
  EntriesToUndo,
  type EntryRow,
  nameKey,
  type PlacedEntry,
  type PlaceInHistory,
  readEntries,
  type RenameEntry,
  renamesIn,
  restoreOf,
  type UndoMember,
} from "./undo-entries";
import { showUndoUnderway, undosUnderway } from "./undo-underway";
import {
  NOTHING_UNSHARED,
  planUnsharing,
  relationshipEnds,
  type UnsharingPlan,
} from "./undo-unsharing";
import { finishRestoredFact } from "../story-facts/fact-history";
import { assertHoldersLocked, holdersOf } from "../story-facts/fact-holders";
import { lockFactNames } from "../story-facts/fact-writes";
import { nameFields } from "../projects/export/field-export-names";
import { LINK } from "./view-text";
import { canonical } from "./world-rows";
import { assertWorldFits, worldLimits } from "./world-size";
import { EventEmitter2 } from "@nestjs/event-emitter";

export type LedgerChange = "CREATE" | "UPDATE" | "DELETE";

export interface LedgerRecordInput {
  projectId: string;
  operation: LedgerChange;
  model: LedgerModel;
  targetId: string;
  /** State before the change; required for UPDATE and DELETE. */
  before?: RecordSnapshot | null;
  /** State after the change; captured automatically when omitted. */
  after?: RecordSnapshot | null;
  /**
   * Groups entries that one action wrote, e.g. a rename and the reference
   * rewrites it caused. The group's first entry carries its own id here.
   */
  operationId?: string;
  /**
   * Starts a group with this entry, for an action that changes several
   * records (moving an era moves its events). Pass the id `record` returns
   * as `operationId` on the other entries; undoing this entry undoes them all.
   */
  opensOperation?: boolean;
  /**
   * Marks an automatic save of a record's text. It extends the record's newest
   * entry when that entry is a sitting still open (see sittings.ts) and the
   * record is as the entry left it, and starts a new sitting otherwise. Only
   * for an UPDATE of one record, outside a batch or operation, that renames
   * nothing and passes `before`, without which it can't be extended.
   */
  sitting?: {
    /**
     * Everyone whose edits this save holds, credited on the entry. The person
     * in the audit context is always credited.
     */
    contributorUserIds: readonly string[];
  };
  /**
   * A change of the world's calendar: the dates it changed for good, which
   * undoing it puts back, how many of them its author was told of, and every
   * row it wrote as it was.
   */
  calendarDates?: {
    forUndo: readonly RewrittenDate[];
    shortened: number;
    replaced: TableRows;
  };
  /**
   * What the restore of an older version left shared with nobody, by grantKey.
   * Kept so that undoing an older entry doesn't share it again.
   */
  unshared?: ReadonlySet<string>;
}

/** One of several records that a change updates. */
export interface LedgerTarget {
  model: LedgerModel;
  targetId: string;
}

/**
 * Bound to one database transaction. Without an audit context (internal
 * calls), capture still locks the record but returns null, and record does
 * nothing, so callers can use the same code path either way.
 */
export interface LedgerWriter {
  readonly enabled: boolean;
  /**
   * Marks a project's own row as changed in this transaction, so its
   * visibility is compared before commit (see projectsMadePrivate). record
   * calls it for Project entries; undo calls it when it reverses one.
   */
  projectChanged(projectId: string): void;
  /**
   * Says that this transaction writes entries of a world directly, as an undo
   * does. Those of any other world are left out of what follows the commit,
   * such as the notice to open pages. record and recordAll say it themselves.
   */
  writesEntriesOf(projectId: string): void;
  /**
   * Shares the world like every change does, for one that locks or writes rows
   * before it captures their record. A change that holds the world can have
   * written the same rows, and would otherwise be waited for in the database.
   */
  shareWorld(projectId: string): Promise<void>;
  /**
   * Lets this transaction change a world that its owner's plan made
   * read-only. Only for showing the world to fewer people, which an owner
   * can always do; the caller checks that it is that.
   */
  allowReadOnly(projectId: string): Promise<void>;
  /**
   * Locks the record until the transaction ends, then snapshots it. Call it
   * before reading anything the write depends on, so a concurrent undo of the
   * same record runs either entirely before or entirely after this write.
   * "delete" also captures what the delete takes with it.
   */
  capture(
    projectId: string,
    model: LedgerModel,
    targetId: string,
    purpose: "update" | "delete",
    options?: {
      /**
       * The name (or title) the update will write, if it sends one. A change
       * is checked against the naming rules, and a real rename takes the
       * project's rename lock before the record lock, so pass it on the
       * transaction's first capture. An unchanged name takes no extra lock.
       */
      newName?: string;
    },
  ): Promise<RecordSnapshot | null>;
  /**
   * capture for updates of many records that rename none of them. Locks the
   * records in the order every write uses (see compareLockOrder) and resolves
   * to their snapshots in the order given. The number of queries doesn't
   * depend on how many there are.
   */
  captureAll(
    projectId: string,
    targets: readonly LedgerTarget[],
  ): Promise<(RecordSnapshot | null)[]>;
  /**
   * For a delete that takes whole other records with it: locks them, and adds
   * what their delete removes and clears to `before`, the capture of the
   * record the entry is about. The entry and its undo then cover them all.
   */
  captureDeletedWith(
    before: RecordSnapshot | null,
    projectId: string,
    entityIds: readonly string[],
  ): Promise<void>;
  /**
   * Appends the entry. Resolves to the id of the group the entry belongs to
   * (its own id when it opens one or is a rename), or undefined when it
   * belongs to none or nothing was recorded.
   */
  record(input: LedgerRecordInput): Promise<string | undefined>;
  /**
   * Appends an UPDATE entry for each record, in the order given, all in the
   * operation when there is one. `before` holds what captureAll returned.
   */
  recordAll(input: {
    projectId: string;
    targets: readonly LedgerTarget[];
    before: readonly (RecordSnapshot | null)[];
    operationId: string | undefined;
  }): Promise<void>;
  /**
   * The id of the entry this transaction last recorded for a record, so a
   * caller can tell its client which entry to undo. Undefined when nothing
   * was recorded for it (or there is no audit context).
   */
  entryIdFor(model: LedgerModel, targetId: string): string | undefined;
}

interface FindOptions {
  targetModel?: string;
  targetId?: string;
  /**
   * A player's view: only the entries this user made, about records the
   * visibility shows.
   */
  player?: { userId: string; visibility: Visibility };
  /** Someone who may restore the world, and is told where they can. */
  mayRestore?: boolean;
  /** The entries of one restore of the world, without the one that opens it. */
  restoreId?: string;
  /** Only the entries that saved this import's records. */
  importId?: string;
  /**
   * Lists an import, and the undo of one, as one entry each. `userId` is the
   * reader, who can undo their own imports.
   */
  foldImports?: { userId: string };
  limit?: number;
  offset?: number;
}

// Nearly every change takes far less. The limit leaves room for a batch of 100
// writes, a rename of a record that thousands of texts link to, and an undo
// that brings back a type with thousands of records.
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 120_000 };

/** How long a write waits for a world that a large change or rename holds. */
export const WORLD_WAIT_MS = 10_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * When to purge a change's pictures again after its visibility version
 * couldn't move: past the age at which every process drops a cached
 * visibility (MAX_CACHE_AGE_MS), with room for requests already answering.
 */
export const STALE_PICTURE_PURGE_DELAY_MS = MAX_CACHE_AGE_MS + 5_000;

/** How many times a unit of work runs before a conflict reaches the caller. */
export const CONFLICT_ATTEMPTS = 3;
// The base pause before running a unit of work again after a conflict.
const CONFLICT_RETRY_MS = 50;

/** The operation a batch records into; its id is set by the first entry. */
interface BatchOperation {
  id: string | undefined;
  /** The batch took the project's rename lock before any write. */
  renameLocked: boolean;
  /** How many entries the batch has recorded so far. */
  entries: number;
}

@Injectable()
export class AuditLedgerService {
  private readonly logger = new Logger(AuditLedgerService.name);
  /** The batch the current call runs in, if any (see batch). */
  private readonly batches = new AsyncLocalStorage<{
    tx: Tx;
    ledger: LedgerWriter;
  }>();

  /** How long a write waits for a busy world; tests shorten it. */
  worldWaitMs = WORLD_WAIT_MS;
  /** How many times a unit of work runs (see retryConflicts); tests change it. */
  conflictAttempts = CONFLICT_ATTEMPTS;

  constructor(
    private prisma: PrismaService,
    private entitlements: EntitlementsService,
    private wikiRevalidation: WikiRevalidationService,
    private events: EventEmitter2,
    private visibilityVersions: VisibilityVersions,
    private committed: CommittedReads,
    private recordChanges: RecordChanges,
  ) {}

  /**
   * Runs a domain write and its ledger entry in one transaction, so a change
   * is never committed without its history entry or vice versa. Retention
   * pruning runs after commit. Inside a batch (see batch) the write joins the
   * batch's transaction and ledger instead of opening its own.
   *
   * When the database rolls the transaction back because of concurrent work
   * (a deadlock or a serialization failure), `work` runs again
   * in a new transaction, a bounded number of times (see retryConflicts). So
   * `work` must be safe to run again: database writes only, nothing done
   * outside the transaction, and no changes to state the caller keeps.
   * Values it generates, such as ids, are simply generated again. A lock
   * wait that reaches lock_timeout is not run again: the client is told to
   * try again at once, so the timeout still caps how long a request waits.
   * While a change to the whole world or another rename holds the world, the
   * transaction ends and `work` runs again after a pause, for up to
   * worldWaitMs (see whenWorldIsFree); while the world is restored, the write
   * is refused at once. A caller that holds something others
   * need meanwhile, such as a turn at the database, passes `waitForWorld:
   * false` and waits itself; it then gets the WorldBusy at once.
   */
  async transact<T>(
    audit: AuditContext | undefined,
    work: (tx: Tx, ledger: LedgerWriter) => Promise<T>,
    { waitForWorld = true }: { waitForWorld?: boolean } = {},
  ): Promise<T> {
    const batch = this.batches.getStore();
    if (batch) return work(batch.tx, batch.ledger);

    return this.rerun(
      async () => {
        const touchedProjects = new Set<string>();
        const changedProjects = new Set<string>();
        const autosavedProjects = new Set<string>();
        let madePrivate: string[] = [];
        let written: WrittenEntry[] = [];
        let hiding: HidingFound = { pictures: [], changed: new Set() };
        let reveals: WorldRecordRevealed[] = [];
        const result = await this.prisma.$transaction(async (tx) => {
          const done = await work(
            tx,
            this.writer(
              tx,
              audit,
              touchedProjects,
              changedProjects,
              null,
              autosavedProjects,
            ),
          );
          madePrivate = await projectsMadePrivate(tx, changedProjects);
          written = await entriesWrittenIn(tx, touchedProjects);
          await this.assertWorldsFit(tx, written);
          hiding = await this.picturesItHides(tx, written);
          reveals = await this.recordsItReveals(tx, written, hiding, audit);
          return done;
        }, TRANSACTION_OPTIONS);
        await this.afterCommit(
          touchedProjects,
          madePrivate,
          written,
          hiding,
          reveals,
          autosavedProjects,
        );
        return result;
      },
      waitForWorld ? this.worldWaitMs : 0,
    );
  }

  /**
   * Runs several writes as one: in one database transaction that every query
   * joins (see PrismaService.runInSharedTransaction), recorded as one
   * operation whose first entry is marked as a batch. Undoing that entry
   * undoes every change the batch made, newest first. When `work` throws,
   * nothing is saved. Resolves to work's result and the batch's history entry
   * (null when the batch changed nothing).
   *
   * With lockRenames, for work that may rename a record whose references
   * are rewritten, the batch takes the project's rename lock first, so the
   * rename never waits for the lock while holding record locks, and renames
   * in one project run one at a time. While another change holds the world, a
   * batch waits as transact does. A batch that can change the world's calendar
   * says so with setsCalendar, and holds the calendar alone from the start (see
   * lockCalendar).
   *
   * Like transact, a batch that collides with concurrent work (a deadlock or
   * a serialization failure) is rolled back and run again
   * from the start, a bounded number of times (see retryConflicts). `work`
   * must be safe to run again: database writes only, with no effects
   * outside the transaction and no changes to state the caller keeps.
   *
   * A batch that records more entries than the project's plan keeps is
   * refused before it commits: retention would prune it whole right away, so
   * it could never be undone (see retainedFilter).
   */
  async batch<T>(
    projectId: string,
    audit: AuditContext,
    work: () => Promise<T>,
    options: { lockRenames: boolean; setsCalendar?: boolean },
  ): Promise<{ result: T; historyEntryId: string | null }> {
    if (this.batches.getStore()) {
      throw new Error("A batch can't run inside another batch.");
    }
    return this.rerun(() => this.batchAttempt(projectId, audit, work, options));
  }

  /** Runs a unit of work again after a busy world or a conflict. */
  private rerun<T>(
    run: () => Promise<T>,
    worldWaitMs = this.worldWaitMs,
  ): Promise<T> {
    const attempt = async () => {
      try {
        return await run();
      } catch (error) {
        // A restore holds the world for longer than a write waits.
        if (error instanceof WorldBusy) {
          await this.assertNotBeingRestored(error.projectId);
        }
        throw error;
      }
    };
    return this.retryConflicts(() => whenWorldIsFree(attempt, worldWaitMs));
  }

  private async assertNotBeingRestored(projectId: string): Promise<void> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { restoringUntil: true },
    });
    if (project) assertNotPaused(project);
  }

  /** One run of a batch; see batch. */
  private async batchAttempt<T>(
    projectId: string,
    audit: AuditContext,
    work: () => Promise<T>,
    {
      lockRenames: renames,
      setsCalendar,
    }: { lockRenames: boolean; setsCalendar?: boolean },
  ): Promise<{ result: T; historyEntryId: string | null }> {
    const touchedProjects = new Set<string>();
    const changedProjects = new Set<string>();
    let madePrivate: string[] = [];
    let written: WrittenEntry[] = [];
    let hiding: HidingFound = { pictures: [], changed: new Set() };
    let reveals: WorldRecordRevealed[] = [];
    const operation: BatchOperation = {
      id: undefined,
      renameLocked: renames,
      entries: 0,
    };
    const result = await this.prisma.runInSharedTransaction(async (tx) => {
      await lockCalendar(tx, projectId, setsCalendar ? "alone" : "shared");
      if (renames) await lockRenames(tx, projectId);
      const ledger = this.writer(
        tx,
        audit,
        touchedProjects,
        changedProjects,
        operation,
      );
      const done = await this.batches.run({ tx, ledger }, work);
      await this.assertFitsHistory(tx, projectId, operation.entries);
      madePrivate = await projectsMadePrivate(tx, changedProjects);
      written = await entriesWrittenIn(tx, touchedProjects);
      await this.assertWorldsFit(tx, written);
      hiding = await this.picturesItHides(tx, written);
      reveals = await this.recordsItReveals(tx, written, hiding, audit);
      return done;
    }, TRANSACTION_OPTIONS);
    await this.afterCommit(
      touchedProjects,
      madePrivate,
      written,
      hiding,
      reveals,
    );
    return { result, historyEntryId: operation.id ?? null };
  }

  /**
   * Tells listeners, after the transaction committed, that projects went
   * from public or unlisted to private, so images cached as public can be
   * purged. Every write that changes a project's visibility, an edit, an
   * undo, or a batch, goes through transact or batch, so this is the one
   * place it is checked.
   */
  private announcePrivate(projectIds: string[]) {
    for (const projectId of projectIds) {
      this.events.emit(PROJECT_MADE_PRIVATE_EVENT, {
        projectId,
      } satisfies ProjectMadePrivate);
    }
  }

  /**
   * Runs a unit of work, a whole transaction, and runs it again when
   * shouldRerunTransaction says the database rolled it back because of
   * concurrent work: a deadlock (40P01) or a serialization failure (40001),
   * which Postgres expects to be retried. A lock timeout (55P03) goes
   * straight to the caller. It tries up to CONFLICT_ATTEMPTS times, pausing
   * briefly with jitter between attempts, outside any transaction; after the
   * last attempt the error goes to the caller, which tells the client to try
   * again (see isRetryableConflict).
   */
  private async retryConflicts<T>(run: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await run();
      } catch (err) {
        if (attempt >= this.conflictAttempts || !shouldRerunTransaction(err)) {
          throw err;
        }
        this.logger.warn(
          `Transaction rolled back by a concurrent change; attempt ${attempt + 1} of ${this.conflictAttempts}`,
        );
        await sleep(CONFLICT_RETRY_MS * attempt * (0.5 + Math.random()));
      }
    }
  }

  /** Refuses a transaction that grows a world past what one may hold. */
  private async assertWorldsFit(
    tx: Tx,
    written: readonly WrittenEntry[],
  ): Promise<void> {
    const grown = written.filter(({ operation }) => operation !== "DELETE");
    for (const id of new Set(grown.map(({ projectId }) => projectId))) {
      await assertWorldFits(tx, this.committed, id);
    }
  }

  /** Refuses a batch that records more entries than the plan's history keeps. */
  private async assertFitsHistory(tx: Tx, projectId: string, entries: number) {
    const { ownerId } = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { ownerId: true },
    });
    const { maxHistoryEntries } = await this.entitlements.limits(ownerId);
    if (entries > maxHistoryEntries) {
      throw new BadRequestException(
        `these changes would add ${entries} entries to the world's history, more than the ${maxHistoryEntries.toLocaleString("en-US")} its plan keeps, so they couldn't be undone; split them across smaller calls`,
      );
    }
  }

  /**
   * A ledger writer bound to one transaction. With `batch`, every entry joins
   * the batch's operation, the first one opening it, and the transaction
   * already holds the rename lock. Worlds in which it records an automatic
   * save are added to `autosavedProjects`.
   */
  private writer(
    tx: Tx,
    audit: AuditContext | undefined,
    touchedProjects: Set<string>,
    changedProjects: Set<string>,
    batch: BatchOperation | null,
    autosavedProjects?: Set<string>,
  ): LedgerWriter {
    // Names of records locked for update, so a write that renames one can
    // rewrite the references that used the old name.
    const priorNames = new Map<string, string | null>();
    // Whether this transaction holds the project's rename lock.
    let renameLocked = batch?.renameLocked ?? false;
    // The last entry recorded for each record, keyed "Model:id".
    const recordedEntries = new Map<string, string>();
    // Projects this transaction has found writable (see assertWritable).
    const writableProjects = new Set<string>();
    // Every write captures or records, so checking both refuses any write
    // to a read-only world before it commits.
    const assertWritable = async (projectId: string, evenReadOnly = false) => {
      if (writableProjects.has(projectId)) return;
      await lockCalendar(tx, projectId, "shared");
      await this.entitlements.assertProjectWritable(tx, projectId, {
        evenReadOnly,
      });
      writableProjects.add(projectId);
    };
    // Worlds this transaction shares or holds (see lockRecords).
    const lockedWorlds = new Set<string>();
    // A change that locks no record, such as a creation, still has to be
    // finished before a change to the whole world starts.
    const assertWorldShared = async (projectId: string) => {
      if (lockedWorlds.has(projectId)) return;
      await shareWorld(tx, projectId);
      lockedWorlds.add(projectId);
    };

    const ledger: LedgerWriter = {
      enabled: audit !== undefined,
      projectChanged: (projectId) => {
        changedProjects.add(projectId);
      },
      writesEntriesOf: (projectId) => {
        touchedProjects.add(projectId);
      },
      shareWorld: async (projectId) => {
        await assertWritable(projectId);
        await assertWorldShared(projectId);
      },
      allowReadOnly: (projectId) => assertWritable(projectId, true),
      capture: async (projectId, model, targetId, purpose, options) => {
        await assertWritable(projectId);
        const ref = { projectId, model, targetId };
        const newName = isRenameableModel(model) ? options?.newName : undefined;
        // Decided from an unlocked read, so plain edits that resend the
        // same name never queue behind renames; checked again below.
        if (newName !== undefined && !renameLocked) {
          const current = await nameOf(tx, model as RenameableModel, targetId);
          if (
            current === null ||
            referenceKey(current) !== referenceKey(newName)
          ) {
            await lockRenames(tx, projectId);
            renameLocked = true;
          }
        }
        await lockRecord(tx, ref);
        lockedWorlds.add(projectId);
        if (purpose === "update" && isRenameableModel(model)) {
          const stored = await nameOf(tx, model, targetId);
          priorNames.set(`${model}:${targetId}`, stored);
          if (newName !== undefined && stored !== null && newName !== stored) {
            assertNameRules(model, newName);
            if (
              !renameLocked &&
              referenceKey(newName) !== referenceKey(stored)
            ) {
              // Someone renamed it between the unlocked read and the lock.
              throw new ConflictException(
                "This item was renamed by someone else just now. Reload it and try again.",
              );
            }
          }
        }
        if (!audit) return null;
        return captureRecord(tx, ref, {
          dependents: purpose === "delete",
        });
      },
      captureAll: async (projectId, targets) => {
        await assertWritable(projectId);
        const refs = targets.map((target) => ({ projectId, ...target }));
        await lockRecords(tx, inLockOrder(refs));
        if (refs.length) lockedWorlds.add(projectId);
        return audit ? captureRecords(tx, refs) : refs.map(() => null);
      },
      captureDeletedWith: async (before, projectId, entityIds) => {
        await assertWritable(projectId);
        const refs = entityIds
          .map((targetId) => ({ targetModel: "Entity", targetId }))
          .sort(compareLockOrder);
        await lockRecords(
          tx,
          refs.map((ref) => refOf(projectId, ref)),
        );
        if (before) {
          await captureEntitiesDeletedWith(tx, projectId, before, entityIds);
        }
      },
      record: async (input) => {
        await assertWritable(input.projectId);
        await assertWorldShared(input.projectId);
        const rename = await renameOf(tx, input, priorNames);
        if (rename && !renameLocked) {
          // A write renamed a record without declaring newName; renaming
          // without the project lock could deadlock, so refuse it.
          throw new ConflictException(
            "This change renames an item and couldn't be applied safely. Try again.",
          );
        }
        let operationId = batch ? batch.id : input.operationId;
        if (input.sitting) {
          assertCanBeSitting(input, batch !== null || rename !== null);
          autosavedProjects?.add(input.projectId);
        }
        if (audit) {
          const id = await this.appendEntry(
            tx,
            { ...input, operationId },
            audit,
          );
          recordedEntries.set(`${input.model}:${input.targetId}`, id);
          touchedProjects.add(input.projectId);
          if (input.model === "Project") changedProjects.add(input.projectId);
          if (batch) batch.entries += 1;
          const opens = batch
            ? batch.id === undefined
            : (rename || input.opensOperation) && !operationId;
          if (opens) {
            operationId = id;
            if (batch) batch.id = id;
            await tx.ledgerEntry.update({
              where: { id },
              data: { operationId, batch: batch !== null },
            });
          }
        }
        if (!audit) await markHistoryIncomplete(tx, [input.projectId]);
        if (input.operation !== "DELETE" && isSourceModel(input.model)) {
          await reindexSource(tx, input.projectId, input.model, input.targetId);
        }
        if (rename) {
          await this.rewriteReferences(tx, ledger, rename, operationId);
        }
        return operationId;
      },
      recordAll: async ({ projectId, targets, before, operationId }) => {
        if (!targets.length) return;
        if (batch && batch.id === undefined) {
          // The first entry of a batch opens its operation.
          await ledger.record({
            ...targets[0]!,
            projectId,
            operation: "UPDATE",
            before: before[0],
          });
          return ledger.recordAll({
            projectId,
            targets: targets.slice(1),
            before: before.slice(1),
            operationId,
          });
        }
        await assertWritable(projectId);
        await assertWorldShared(projectId);
        if (audit) {
          const ids = await this.appendUpdates(
            tx,
            projectId,
            targets,
            before,
            batch ? batch.id : operationId,
            audit,
          );
          for (const [key, id] of ids) recordedEntries.set(key, id);
          touchedProjects.add(projectId);
          if (batch) batch.entries += targets.length;
        } else {
          await markHistoryIncomplete(tx, [projectId]);
        }
        await reindexAll(tx, projectId, targets);
      },
      entryIdFor: (model, targetId) =>
        recordedEntries.get(`${model}:${targetId}`),
    };
    return ledger;
  }

  /**
   * Writes one ledger entry inside the caller's transaction, or for an
   * automatic save extends the open sitting. Resolves to the entry's id.
   */
  async appendEntry(
    tx: Tx,
    input: LedgerRecordInput,
    actor: AuditContext,
  ): Promise<string> {
    const after =
      input.after !== undefined
        ? input.after
        : input.operation === "DELETE"
          ? null
          : await captureRecord(
              tx,
              {
                projectId: input.projectId,
                model: input.model,
                targetId: input.targetId,
              },
              { dependents: false },
            );
    const now = new Date();
    const writers = input.sitting
      ? withoutRepeats([
          actorUserId(actor),
          ...input.sitting.contributorUserIds,
        ])
      : [];
    if (input.sitting && input.before && after) {
      const [beforeView, afterView] = updateViews(input.before, after);
      const extended = await extendSitting(tx, input, {
        before: input.before,
        after,
        beforeView,
        afterView,
        writers,
        now,
      });
      if (extended) return extended;
    }
    const created = await tx.ledgerEntry.create({
      data: {
        ...entryData({ ...input, after }, actor),
        ...(input.sitting && {
          createdAt: now,
          sittingOpenedAt: now,
          lastChangedAt: now,
          contributorUserIds: writers,
        }),
      },
      select: { id: true },
    });
    return created.id;
  }

  /**
   * Writes an UPDATE entry for each record inside the caller's transaction.
   * Resolves to the entries' ids, keyed "Model:id".
   */
  private async appendUpdates(
    tx: Tx,
    projectId: string,
    targets: readonly LedgerTarget[],
    before: readonly (RecordSnapshot | null)[],
    operationId: string | undefined,
    actor: AuditContext,
  ): Promise<Map<string, string>> {
    const after = await captureRecords(
      tx,
      targets.map((target) => ({ projectId, ...target })),
    );
    const data = targets.map((target, index) => {
      const entry = entryData(
        {
          ...target,
          projectId,
          operation: "UPDATE",
          operationId,
          before: before[index],
          after: after[index]!,
        },
        actor,
      );
      if (
        isRenameableModel(target.model) &&
        before[index] &&
        nameKey(entry.beforeData) !== nameKey(entry.afterData)
      ) {
        // Only capture and record take the rename lock and rewrite links.
        throw new Error(`recordAll was given a renamed ${target.model}`);
      }
      return entry;
    });
    const created = await tx.ledgerEntry.createManyAndReturn({
      data,
      select: { id: true, targetModel: true, targetId: true },
    });
    return new Map(
      created.map((entry) => [
        `${entry.targetModel}:${entry.targetId}`,
        entry.id,
      ]),
    );
  }

  /**
   * Which of a project's entries its plan keeps: the newest
   * `min(max, max(floor, entries inside the time window))`, as "at or after
   * the oldest kept entry" in (createdAt, sequence) order. An operation's
   * entries (a batch, a rename and its rewrites, an era move) are written in
   * one transaction, so its first entry, which opens it, comes first in that
   * order. When the cutoff falls inside an operation, its first entry is cut
   * and the whole operation goes with it: an operation is as old as the change
   * that started it, it is never undone in part, and the plan's cap is never
   * exceeded. The project then keeps fewer than the newest N entries by the
   * operation's remaining entries.
   * An older sitting whose last save came after the oldest kept entry is kept
   * on top of those: its latest change is as new as they are, and an
   * incremental export relies on no change being deleted before an older one.
   * Entries outside it are hidden and cannot be undone even before the prune
   * that deletes them has run, so the rule is exact. Returns null when every
   * entry is kept.
   */
  private async retainedFilter(
    projectId: string,
  ): Promise<Prisma.LedgerEntryWhereInput | null> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { ownerId: true },
    });
    if (!project) throw new NotFoundException("Project not found");
    const { historyRetentionDays, minHistoryEntries, maxHistoryEntries } =
      await this.entitlements.limits(project.ownerId);

    const windowStart = new Date(Date.now() - historyRetentionDays * DAY_MS);
    const inWindow = await this.prisma.ledgerEntry.count({
      where: { projectId, ...COUNTED, createdAt: { gte: windowStart } },
    });
    const keep = Math.min(
      maxHistoryEntries,
      Math.max(minHistoryEntries, inWindow),
    );
    const oldestKept = await this.prisma.ledgerEntry.findFirst({
      where: { projectId, ...COUNTED },
      orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
      skip: keep - 1,
      select: { createdAt: true, sequence: true },
    });
    if (!oldestKept) return null;
    const anyOlder = await this.prisma.ledgerEntry.findFirst({
      where: { projectId, ...olderThan(oldestKept) },
      select: { id: true },
    });
    if (!anyOlder) return null;
    const newest: Prisma.LedgerEntryWhereInput = {
      OR: [
        { createdAt: { gt: oldestKept.createdAt } },
        {
          createdAt: oldestKept.createdAt,
          sequence: { gte: oldestKept.sequence },
        },
        {
          // Without the null check, NOT of this whole filter would be null,
          // not true, for every entry that isn't a sitting.
          AND: [
            { lastChangedAt: { not: null } },
            { lastChangedAt: { gte: oldestKept.createdAt } },
          ],
        },
      ],
    };

    // Operations the cutoff splits. Their kept entries were written in the
    // same transaction as their cut first entry, so within the longest a
    // transaction can run of the cutoff.
    const nearCutoff = await this.prisma.ledgerEntry.findMany({
      where: {
        projectId,
        AND: [newest],
        operationId: { not: null },
        createdAt: {
          lte: new Date(
            oldestKept.createdAt.getTime() + TRANSACTION_OPTIONS.timeout,
          ),
        },
      },
      distinct: ["operationId"],
      select: { operationId: true },
    });
    const operationIds = nearCutoff.map((e) => e.operationId!);
    const keptOpeners = await this.prisma.ledgerEntry.findMany({
      where: { projectId, id: { in: operationIds }, AND: [newest] },
      select: { id: true },
    });
    const kept = new Set(keptOpeners.map((e) => e.id));
    const split = operationIds.filter((id) => !kept.has(id));
    if (!split.length) return newest;
    return {
      AND: [
        newest,
        { OR: [{ operationId: null }, { operationId: { notIn: split } }] },
      ],
    };
  }

  /**
   * What `added` new entries do to a project's history under the rule of
   * retainedFilter: how many the plan keeps, and whether entries that are
   * there now are deleted to make room. A null project is one that is made
   * for them.
   */
  async historyAfter(
    projectId: string | null,
    ownerId: string,
    added: number,
  ): Promise<{ limit: number; losesEarlier: boolean }> {
    const { historyRetentionDays, minHistoryEntries, maxHistoryEntries } =
      await this.entitlements.limits(ownerId);
    const limit = maxHistoryEntries;
    if (projectId === null) return { limit, losesEarlier: false };
    const windowStart = new Date(Date.now() - historyRetentionDays * DAY_MS);
    const [all, inWindow] = await Promise.all([
      this.prisma.ledgerEntry.count({ where: { projectId, ...COUNTED } }),
      this.prisma.ledgerEntry.count({
        where: { projectId, createdAt: { gte: windowStart }, ...COUNTED },
      }),
    ]);
    const keep = Math.min(limit, Math.max(minHistoryEntries, inWindow + added));
    return { limit, losesEarlier: all > 0 && all + added > keep };
  }

  async findByProject(projectId: string, options?: FindOptions) {
    const retained = await this.retainedFilter(projectId);
    const where: Prisma.LedgerEntryWhereInput = {
      projectId,
      ...(retained && { AND: [retained] }),
    };
    if (options?.targetModel) where.targetModel = options.targetModel;
    if (options?.targetId) where.targetId = options.targetId;
    if (options?.restoreId) {
      where.restoreId = options.restoreId;
      where.batch = false;
    } else if (!options?.targetId) {
      // A restore is one item of the list, however many records it changed.
      where.OR = COUNTED.OR;
    }
    if (options?.player) {
      where.AND = [
        ...(retained ? [retained] : []),
        await this.playerEntries(projectId, options.player),
      ];
    }
    if (options?.importId) {
      where.importId = options.importId;
      where.operation = { not: "UNDO" };
    }
    // A record's own history, a player's, and an import's list every entry.
    const foldsImports =
      options?.foldImports &&
      !options.targetId &&
      !options.player &&
      !options.importId;
    const imports = foldsImports
      ? await foldedImports(this.prisma, where)
      : new Map<bigint, FoldedImport>();
    if (imports.size) {
      where.AND = [
        ...[where.AND ?? []].flat(),
        { OR: [{ importId: null }, { sequence: { in: [...imports.keys()] } }] },
      ];
    }

    const [found, total, reach] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where,
        omit: {
          ...ENTRY_OMIT,
          restoreId: false,
          sequence: false,
          beforeData: true,
          afterData: true,
        },
        orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
        take: options?.limit ?? 50,
        skip: options?.offset ?? 0,
      }),
      this.prisma.ledgerEntry.count({ where }),
      // The world is restored to before all of an import, not a part of it.
      options?.mayRestore && !options.importId
        ? this.reachForList(projectId, retained)
        : null,
    ]);

    const restorable = new Set<string>();
    const standing = new Map<string, FoldedImport>();
    const listed = await withValues(this.prisma, found, {
      // What is left of an entry doesn't say which names a player may read.
      named: !options?.player,
    });
    const entries = listed.map(({ sequence, ...entry }) => {
      const folded = imports.get(sequence);
      if (folded) standing.set(entry.id, folded);
      const isMember = entry.restoreId !== null && !entry.batch;
      const cut = reach?.cutImport;
      const isCutShort =
        cut?.importId === folded?.importId && cut?.isUndo === folded?.isUndo;
      if (
        reach &&
        sequence > reach.after &&
        !isMember &&
        !(folded && isCutShort)
      ) {
        restorable.add(entry.id);
      }
      return entry;
    });
    const described = await this.withUndoes(
      projectId,
      await this.describe(
        projectId,
        await asSeenBy(entries, options?.player?.visibility),
        options?.player,
      ),
      options?.player,
    );
    return {
      entries: (options?.foldImports
        ? await withImports(
            this.prisma,
            projectId,
            described,
            standing,
            options.foldImports.userId,
            retained,
          )
        : described.map((entry) => ({ ...entry, import: null }))
      ).map((entry) => ({
        ...entry,
        canRestoreBefore: restorable.has(entry.id),
      })),
      total,
    };
  }

  /**
   * The entry of the world's list that this one is shown in: the first one of
   * its import, and otherwise itself.
   */
  async listedEntry(
    projectId: string,
    id: string,
  ): Promise<{ id: string; summary: string; import: ImportRef | null }> {
    const ref = await importOf(this.prisma, { projectId, id });
    if (!ref) {
      const { summary } = await this.findById(projectId, id);
      return { id, summary, import: null };
    }
    const { importId, isUndo } = ref;
    const imports = await foldedImports(this.prisma, { projectId, importId });
    const [sequence, folded] = [...imports].find(
      ([, each]) => each.isUndo === isUndo,
    )!;
    const first = await this.prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId, sequence },
      select: { id: true },
    });
    const [listed] = await withImports(
      this.prisma,
      projectId,
      [await this.findById(projectId, first.id)],
      new Map([[first.id, folded]]),
      "",
      null,
    );
    return { id: first.id, summary: listed!.summary, import: ref };
  }

  /**
   * The reach for a page of the list, which only offers restores: starting
   * one works it out again. It reads the world's whole history, so it is kept
   * until the next entry, and a minute at most, since entries also expire.
   */
  private async reachForList(
    projectId: string,
    retained: Prisma.LedgerEntryWhereInput | null,
  ): Promise<Reach> {
    const newest = await this.prisma.ledgerEntry.findFirst({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    const now = Date.now();
    const known = this.reaches.get(projectId);
    if (known && known.newestId === newest?.id && known.until > now) {
      return known.reach;
    }
    const reach = await reachOf(this.prisma, projectId, retained);
    for (const [id, { until }] of this.reaches) {
      if (until <= now) this.reaches.delete(id);
    }
    this.reaches.set(projectId, {
      newestId: newest?.id,
      until: now + REACH_KEPT_MS,
      reach,
    });
    return reach;
  }
  private readonly reaches = new Map<
    string,
    { newestId: string | undefined; until: number; reach: Reach }
  >();

  /**
   * Adds how many records one undo of each entry takes back. The first entry
   * of an operation takes back all of it. A player gets null, because the
   * number would tell them of records that they can't see.
   */
  private async withUndoes<
    T extends { id: string; operationId: string | null },
  >(
    projectId: string,
    entries: T[],
    player: FindOptions["player"],
  ): Promise<Array<T & { undoes: number | null }>> {
    if (player) return entries.map((entry) => ({ ...entry, undoes: null }));
    const opening = entries
      .filter(({ id, operationId }) => operationId === id)
      .map(({ id }) => id);
    const counts = opening.length
      ? await this.prisma.$queryRaw<{ operationId: string; records: number }[]>`
          SELECT "operationId",
                 count(DISTINCT ("targetModel", "targetId"))::int AS "records"
          FROM "ledger_entries"
          WHERE "projectId" = ${projectId}
            AND "operationId" = ANY(${opening})
            AND "operation" <> 'UNDO'
            AND "undoneByEntryId" IS NULL
          GROUP BY "operationId"`
      : [];
    const records = new Map(counts.map((c) => [c.operationId, c.records]));
    return entries.map((entry) => ({
      ...entry,
      undoes: records.get(entry.id) ?? 1,
    }));
  }

  /**
   * The entries a player's history lists: those they alone made, about records
   * they can see. A sitting others wrote in too holds their words, some of
   * which the player may never have seen. Of an operation, such as a rename
   * and the links it rewrote, they get its first entry and the ones that
   * changed something they can see on their own characters. An entry for a rewritten link in a secret section,
   * or in another record, would tell them that something they can't see
   * there links to their character.
   */
  private async playerEntries(
    projectId: string,
    { userId, visibility }: NonNullable<FindOptions["player"]>,
  ): Promise<Prisma.LedgerEntryWhereInput> {
    const own = [...visibility.ownCharacters];
    const opensOperation = {
      operationId: { equals: this.prisma.ledgerEntry.fields.id },
    };
    const parts = own.length
      ? await this.prisma.ledgerEntry.findMany({
          where: {
            projectId,
            actorUserId: userId,
            targetModel: "Entity",
            targetId: { in: own },
            operation: "UPDATE",
            operationId: { not: null },
            NOT: opensOperation,
          },
          select: {
            id: true,
            targetModel: true,
            targetId: true,
            beforeData: true,
            afterData: true,
          },
        })
      : [];
    const same = (a: unknown, b: unknown) =>
      JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const namesOf = (data: unknown) =>
      (data as Record<string, unknown> | null)?.names;
    const unseen = (await asSeenBy(parts, visibility))
      .filter(
        (entry, index) =>
          same(entry.beforeData, entry.afterData) &&
          // Left out of what they see, though they can change other names.
          same(
            namesOf(parts[index]!.beforeData),
            namesOf(parts[index]!.afterData),
          ),
      )
      .map((entry) => entry.id);
    return {
      actorUserId: userId,
      AND: [
        {
          OR: [
            { contributorUserIds: { isEmpty: true } },
            { contributorUserIds: { equals: [userId] } },
          ],
        },
        visibility.where.ledgerEntry(),
        {
          OR: [
            { operationId: null },
            opensOperation,
            { targetId: { in: own }, id: { notIn: unseen } },
          ],
        },
      ],
    };
  }

  async findById(
    projectId: string,
    id: string,
    player?: FindOptions["player"],
  ) {
    const retained = await this.retainedFilter(projectId);
    const entry = await this.prisma.ledgerEntry.findFirst({
      where: {
        id,
        projectId,
        AND: [
          ...(retained ? [retained] : []),
          ...(player ? [await this.playerEntries(projectId, player)] : []),
        ],
      },
      omit: { ...ENTRY_OMIT, restoreId: false },
    });
    if (!entry) throw new NotFoundException("Ledger entry not found");
    const [described] = await this.withUndoes(
      projectId,
      await this.describe(
        projectId,
        await asSeenBy([entry], player?.visibility),
        player,
      ),
      player,
    );
    return described!;
  }

  /**
   * Entries as the REST API returns them: while the world has "Use pronouns"
   * off, an entity entry's raw snapshots have no top-level `pronouns` key. The
   * stored snapshots are untouched, so undo still restores them.
   */
  async withoutHiddenPronouns<
    T extends { targetModel: string; beforeData: unknown; afterData: unknown },
  >(projectId: string, entries: T[]): Promise<T[]> {
    const { usePronouns } = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { usePronouns: true },
    });
    if (usePronouns) return entries;
    return entries.map((entry) =>
      entry.targetModel === "Entity"
        ? {
            ...entry,
            beforeData: withoutPronouns(entry.beforeData),
            afterData: withoutPronouns(entry.afterData),
          }
        : entry,
    );
  }

  /**
   * Adds what the history shows of each entry: its record, summary, and field
   * changes (see describeEntry), its people, and the texts it can restore.
   */
  private async describe<T extends DescribableEntry & ListedEntry>(
    projectId: string,
    entries: T[],
    player: FindOptions["player"],
  ): Promise<Described<T>[]> {
    if (entries.length === 0) return [];
    const personIds = withoutRepeats(entries.flatMap(writersOf));
    const [context, persons, texts, restores, underway] = await Promise.all([
      this.describeContext(projectId, entries),
      personIds.length === 0
        ? Promise.resolve([])
        : this.prisma.user.findMany({
            where: { id: { in: personIds } },
            select: { id: true, name: true, username: true },
          }),
      // Players can't restore a text.
      player ? null : this.restorableTexts(projectId, entries),
      // Nor may they know of a restore.
      player ? new Map<string, never>() : this.restoresOf(entries),
      undosUnderway(
        this.prisma,
        entries
          .filter(({ undoneByEntryId }) => undoneByEntryId === null)
          .flatMap(({ id, operationId }) => [id, operationId ?? id]),
      ),
    ]);
    const people = new Map(
      persons.map((p): [string, HistoryPerson] => [
        p.id,
        { id: p.id, name: p.name?.trim() || p.username },
      ]),
    );
    return entries.map(({ restoreId, ...entry }) => {
      const restore = (restoreId && restores.get(restoreId)) || null;
      const description = describeEntry(entry, context);
      return {
        ...entry,
        ...description,
        ...(restore &&
          entry.batch && { summary: RESTORE_SUMMARY, changes: [] }),
        restore: restore && { ...restore, opens: entry.batch },
        person: (entry.actorUserId && people.get(entry.actorUserId)) || null,
        contributors: writersOf(entry).flatMap((id) => people.get(id) ?? []),
        restorableTexts: texts?.get(entry.id) ?? [],
        canRestoreBefore: false,
        // Undoing the entry that opens an operation undoes all of it.
        undoing:
          entry.undoneByEntryId === null &&
          (underway.has(entry.id) ||
            (entry.operationId !== null && underway.has(entry.operationId))),
      };
    });
  }

  /** The restores of the world that wrote these entries, by id. */
  private async restoresOf(
    entries: readonly ListedEntry[],
  ): Promise<Map<string, { id: string; at: string; undoes: string | null }>> {
    const ids = withoutRepeats(
      entries.map(({ restoreId }) => restoreId ?? null),
    );
    if (!ids.length) return new Map();
    const restores = await this.prisma.worldRestore.findMany({
      where: { id: { in: ids } },
      select: { id: true, at: true, undoneRestoreId: true },
    });
    const undone = await undoneMoments(this.prisma, restores);
    return new Map(
      restores.map(({ id, at }) => [
        id,
        { id, at: at.toISOString(), undoes: undone.get(id) ?? null },
      ]),
    );
  }

  /** Describes changes that are no entries, such as those of a preview. */
  async describeChanges(
    projectId: string,
    changes: readonly DescribableEntry[],
  ): Promise<EntryDescription[]> {
    if (!changes.length) return [];
    const context = await this.describeContext(projectId, changes);
    return changes.map((change) => describeEntry(change, context));
  }

  /** What describing these entries needs to know of the world. */
  private async describeContext(
    projectId: string,
    entries: readonly DescribableEntry[],
  ): Promise<DescribeContext> {
    const [builtIn, itemTypes, project] = await Promise.all([
      this.prisma.entityFieldSchema.findMany({
        where: { projectId },
        select: { entityType: true, fieldSchema: true },
      }),
      this.prisma.itemType.findMany({
        where: { projectId },
        select: { id: true, fieldSchema: true },
      }),
      this.prisma.project.findUniqueOrThrow({
        where: { id: projectId },
        select: { usePronouns: true },
      }),
    ]);
    const fieldSchemas = new Map<string, FieldDefinition[]>([
      ...builtIn.map(
        (s) => [s.entityType, readFieldSchema(s.fieldSchema)] as const,
      ),
      ...itemTypes.map((t) => [t.id, readFieldSchema(t.fieldSchema)] as const),
    ]);

    const referenced = new Set<string>();
    for (const entry of entries) {
      for (const id of entityRefValues(entry, fieldSchemas)) referenced.add(id);
    }
    const { workIds, chapterIds } = formatSources(entries);
    const linked = {
      where: { projectId, id: { in: [...referenced] } },
      select: { id: true, name: true },
    };
    const [entities, quests, works] = await Promise.all([
      referenced.size ? this.prisma.entity.findMany(linked) : [],
      referenced.size ? this.prisma.quest.findMany(linked) : [],
      workIds.length || chapterIds.length
        ? this.prisma.work.findMany({
            where: {
              projectId,
              OR: [
                { id: { in: workIds } },
                { chapters: { some: { id: { in: chapterIds } } } },
              ],
            },
            select: {
              id: true,
              format: true,
              chapters: {
                where: { id: { in: chapterIds } },
                select: { id: true },
              },
            },
          })
        : [],
    ]);
    return {
      fieldSchemas,
      entityNames: new Map(
        [...entities, ...quests].map((record) => [record.id, record.name]),
      ),
      formats: new Map(
        works.flatMap(({ id, format, chapters }) =>
          [id, ...chapters.map((c) => c.id)].map(
            (key) => [key, format] as const,
          ),
        ),
      ),
      usePronouns: project.usePronouns,
    };
  }

  /**
   * The texts each entry can restore, by entry id: those of its version (see
   * textsOfVersion), unless it is the record's newest entry, whose texts are
   * the current ones, or the record is gone.
   */
  private async restorableTexts(
    projectId: string,
    entries: (DescribableEntry & ListedEntry)[],
  ): Promise<Map<string, HistoryText[]>> {
    const versions = entries.flatMap((entry) => {
      const texts = textsOfVersion(entry);
      return texts.length ? [{ entry, texts }] : [];
    });
    if (!versions.length) return new Map();
    const idsByModel = new Map<LedgerModel, Set<string>>();
    for (const { entry } of versions) {
      const model = entry.targetModel as LedgerModel;
      idsByModel.set(
        model,
        (idsByModel.get(model) ?? new Set()).add(entry.targetId),
      );
    }
    const targetIds = [...new Set(versions.map(({ entry }) => entry.targetId))];
    const [newest, ...existing] = await Promise.all([
      this.prisma.$queryRaw<{ id: string }[]>`
        SELECT DISTINCT ON ("targetModel", "targetId") "id"
        FROM "ledger_entries"
        WHERE "projectId" = ${projectId}
          AND "targetModel" = ANY(${[...idsByModel.keys()]}::text[])
          AND "targetId" = ANY(${targetIds}::text[])
        ORDER BY "targetModel", "targetId", "createdAt" DESC, "sequence" DESC`,
      ...[...idsByModel].map(async ([model, ids]) => {
        const found = await existingRecords(this.prisma, model, [...ids]);
        return [model, found] as const;
      }),
    ]);
    const current = new Set(newest.map((row) => row.id));
    const present = new Map<string, Set<string>>(existing);
    return new Map(
      versions
        .filter(
          ({ entry }) =>
            !current.has(entry.id) &&
            present.get(entry.targetModel)?.has(entry.targetId),
        )
        .map(({ entry, texts }) => [entry.id, texts]),
    );
  }

  /**
   * Throws unless a player may undo the entry: it opens its operation (or
   * stands alone), they alone made every entry of the operation, and each one is
   * an update of a character they may still
   * edit that changed only what a player may change (isPlayerEditableChange),
   * or, after a rename of such a character, a rewrite of the links to it.
   * The fields decide, not the role the person had then: an entry they made
   * as an Author/GM that changed a status is refused, and one that changed
   * only the backstory undoes the way a player's own edit would.
   */
  private async assertPlayerMayUndo(
    db: Tx,
    projectId: string,
    entryId: string,
    player: UndoingPlayer,
  ): Promise<void> {
    const entry = await db.ledgerEntry.findFirst({
      where: { id: entryId, projectId },
      select: {
        operationId: true,
        actorUserId: true,
        contributorUserIds: true,
      },
    });
    if (
      !entry ||
      entry.actorUserId !== player.userId ||
      writersOf(entry).some((id) => id !== player.userId)
    ) {
      throw new NotFoundException("Ledger entry not found");
    }
    const refused = () =>
      new ForbiddenException(
        "Players can undo only their own changes to their characters",
      );
    // Only an operation's first entry, which undoes all of it: undoing one
    // link rewrite alone would leave the rename half undone.
    if (entry.operationId !== null && entry.operationId !== entryId) {
      throw refused();
    }
    const group = await db.ledgerEntry.findMany({
      where: {
        projectId,
        OR: [{ id: entryId }, { operationId: entry.operationId ?? entryId }],
      },
      select: {
        id: true,
        actorUserId: true,
        targetModel: true,
        targetId: true,
        operation: true,
      },
    });
    const isOwnUpdate = (row: (typeof group)[number]) =>
      row.operation === "UPDATE" && row.actorUserId === player.userId;
    if (!group.every(isOwnUpdate)) throw refused();
    const idsOf = (rows: typeof group) => rows.map(({ id }) => id);
    const edits = (
      await readEntries(
        db,
        idsOf(
          group.filter(
            (row) =>
              row.targetModel === "Entity" &&
              player.ownCharacterIds.has(row.targetId),
          ),
        ),
      )
    ).filter((row) => isPlayerEditableChange(row.beforeData, row.afterData));
    if (!edits.length) throw refused();
    // A rename of their character rewrote the links to it in other records;
    // those rewrites are part of the rename and undo with it.
    const rename = edits
      .map((row) => ({
        from: nameOfView(row.beforeData),
        to: nameOfView(row.afterData),
      }))
      .find(
        (names): names is { from: string; to: string } =>
          names.from !== null &&
          names.to !== null &&
          referenceKey(names.from) !== referenceKey(names.to),
      );
    const edited = new Set(edits.map(({ id }) => id));
    const others = group.filter(({ id }) => !edited.has(id));
    if (!others.length) return;
    if (!rename) throw refused();
    const prefixes = await loadPrefixes(db, projectId);
    for (const part of inRewriteBatches(idsOf(others))) {
      const rows = await readEntries(db, part);
      if (!rows.every((row) => isLinkRewrite(row, rename, prefixes))) {
        throw refused();
      }
    }
  }

  /**
   * Reverses the change an entry recorded and appends an UNDO entry, in one
   * transaction. The entry is claimed with a conditional update first, so of
   * two concurrent undo requests exactly one reverses the change. Undoing the
   * first entry of an operation (a rename) also reverses the rest of it (the
   * reference rewrites); every part is checked before anything changes.
   *
   * Something secret that gets earlier words back, or comes back after it was
   * deleted, is shared with nobody (see planUnsharing). An UNDO entry can't be
   * undone, so only an author sharing it again lets anyone read it. A player's
   * undo leaves all sharing as it is: they undo only their own edits to a
   * character they read in full, and could type the same words again.
   *
   * Pass `player` when a player undoes: only a change assertPlayerMayUndo
   * accepts is undone. Any other refusal can name a record changed since that
   * they can't see, so it becomes PLAYER_UNDO_REFUSED.
   *
   * The returned `notices` tell the person what the undo left out.
   */
  async undo(
    viewer: WorldViewer,
    entryId: string,
    actor: AuditContext,
    player?: UndoingPlayer,
  ) {
    const projectId = viewer.project.id;
    if (player) {
      await this.assertPlayerMayUndo(this.prisma, projectId, entryId, player);
    }
    // An undo can rename the world or change its visibility; the wiki pages
    // of the address it had then need their own refresh (see afterCommit).
    const wikiBefore = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { slug: true, visibility: true },
    });
    const result = await this.undoEntry(viewer, entryId, actor, player).catch(
      (error: unknown) => {
        if (error instanceof PlayerMayNotUndo) throw error.refusal;
        if (player && error instanceof HttpException) {
          throw new ConflictException(PLAYER_UNDO_REFUSED);
        }
        throw error;
      },
    );
    // An undo writes its entries directly, not through record; afterCommit
    // finds its world by the transaction's entries and refreshes it.
    if (wikiBefore && wikiBefore.visibility !== "PRIVATE") {
      const wikiAfter = await this.prisma.project.findUnique({
        where: { id: projectId },
        select: { slug: true, visibility: true },
      });
      if (
        wikiAfter?.slug !== wikiBefore.slug ||
        wikiAfter.visibility !== wikiBefore.visibility
      ) {
        void this.wikiRevalidation.worldChanged(wikiBefore.slug);
      }
    }
    return result;
  }

  /** What undoing the entry would do now that the person should know first. */
  async previewUndo(
    projectId: string,
    requestedId: string,
  ): Promise<UndoPreview> {
    await this.findById(projectId, requestedId);
    const entryId = await this.entryToUndo(projectId, requestedId);
    return this.prisma.$transaction(async (tx) => {
      const undone = await EntriesToUndo.find(tx, projectId, entryId);
      if (!undone) throw new NotFoundException("Ledger entry not found");
      assertUndoable(undone.opener);
      const renames: RenameEntry[] = [];
      for await (const entries of undone.parts()) {
        renames.push(...renamesIn(entries));
      }
      const plan = await planUnsharing(tx, undone, renames);
      const notices = plan.notices("will");
      const deletes = undone.all.filter(
        ({ operation }) => operation === "DELETE",
      );
      for (const members of inRewriteBatches(deletes)) {
        for (const deleted of await undone.read(members)) {
          if (!deleted.restore) continue;
          const { rows, cascade } = deleted.restore;
          const grants = await grantsOfDeleted(
            tx,
            deleted,
            mergeRows(rows, cascade),
            plan.unshared,
          );
          notices.push(...grants.notices);
        }
      }
      return { notices: [...new Set(notices)] };
    }, TRANSACTION_OPTIONS);
  }

  /**
   * The entry to undo for this one. A merge of story facts is undone as a
   * whole: with only the merged fact back, its id in the game data export would
   * belong to two facts. Refuses a part of a merge that is itself part of a
   * larger change, whose other parts the person may want to keep.
   */
  private async entryToUndo(
    projectId: string,
    entryId: string,
  ): Promise<string> {
    const entry = await this.prisma.ledgerEntry.findFirst({
      where: { id: entryId, projectId, operationId: { not: null } },
    });
    if (!entry || entry.operationId === entryId) return entryId;
    const opener = await this.prisma.ledgerEntry.findFirst({
      where: { id: entry.operationId!, projectId },
      select: { id: true, targetModel: true, batch: true },
    });
    if (opener?.targetModel === "StoryFact" && !opener.batch) return opener.id;
    if (entry.targetModel !== "StoryFact") return entryId;
    const mergedInto = (data: unknown) =>
      JSON.stringify(
        (data as Record<string, unknown> | null)?.mergedExportKeys ?? [],
      );
    const fact = restoreOf(entry)?.rows.storyFact?.[0];
    const isMerge =
      entry.operation === "UPDATE"
        ? mergedInto(entry.beforeData) !== mergedInto(entry.afterData)
        : entry.operation === "DELETE" &&
          (await this.prisma.storyFact.count({
            where: {
              projectId,
              mergedExportKeys: { has: String(fact?.exportKey) },
            },
          })) > 0;
    if (isMerge) {
      throw new ConflictException(
        "This is part of merging two story facts. Undo the whole change it was made in.",
      );
    }
    return entryId;
  }

  private async undoEntry(
    viewer: WorldViewer,
    requestedId: string,
    actor: AuditContext,
    player: UndoingPlayer | undefined,
  ) {
    const projectId = viewer.project.id;
    const entryId = await this.entryToUndo(projectId, requestedId);
    const retained = await this.retainedFilter(projectId);
    return this.transact(actor, async (tx, ledger) => {
      // An undo writes its entries directly, not through the ledger writer.
      ledger.writesEntriesOf(projectId);
      await this.entitlements.assertProjectWritable(tx, projectId);
      const found = await tx.ledgerEntry.findFirst({
        where: {
          id: entryId,
          projectId,
          ...(retained && { AND: [retained] }),
        },
        select: { operationId: true },
      });
      if (!found) throw new NotFoundException("Ledger entry not found");
      // Undoing a change to the world's settings can change its calendar.
      const changesWorld = await tx.ledgerEntry.count({
        where: {
          projectId,
          targetModel: "Project",
          OR: [{ id: entryId }, { operationId: entryId }],
        },
      });
      await lockCalendar(tx, projectId, changesWorld ? "alone" : "shared");
      await showUndoUnderway(tx, entryId);
      // Undoing a rename changes names and rewrites text like a rename does,
      // so it queues behind other renames the same way.
      if (found.operationId === entryId) await lockRenames(tx, projectId);

      // Waits for any write or undo in flight on the records this undo
      // changes, so the checks below see their committed results. An
      // operation's entries were all written in one transaction and never
      // change (an entry that automatic saves extend is in no operation), so
      // what they hold can be read before locking; locking all the records up
      // front, in the order writes use, keeps the undo from deadlocking with a
      // write that holds one of them.
      const unchecked = await EntriesToUndo.find(tx, projectId, entryId);
      if (!unchecked) throw new NotFoundException("Ledger entry not found");
      const touched = await touchedByUndo(tx, unchecked);
      const memberships = touched.legacyMemberships.flatMap((l) => l.written);
      if (Math.max(touched.pairs.size, memberships.length) > batchSizes.lock) {
        // They are locked after the records, when this undo would otherwise
        // hold its world shared (see lockWorld).
        await lockWorld(tx, projectId);
      }
      await lockRecords(tx, inLockOrder([...touched.records.values()]));
      // Again under the lock: someone else's automatic save may have joined
      // the entry since the first check.
      if (player) {
        await this.assertPlayerMayUndo(tx, projectId, entryId, player).catch(
          (error: unknown) => {
            throw error instanceof HttpException
              ? new PlayerMayNotUndo(error)
              : error;
          },
        );
      }
      if (touched.usesFacts) {
        await lockFactNames(tx, projectId);
        await assertHoldersLocked(tx, touched.factIds, [
          ...touched.records.values(),
        ]);
      }

      const entries = await EntriesToUndo.find(tx, projectId, entryId);
      if (!entries) throw new NotFoundException("Ledger entry not found");
      const { opener, group } = entries;
      assertUndoable(opener);
      // A lone member of an operation counts the operation's later entries
      // too: a batch can change the same record twice.
      const opens = opener.operationId === opener.id;
      const changed = await changedSince(
        tx,
        [opener],
        opens ? opener.id : null,
      );
      if (changed.has(opener.id)) {
        throw new ConflictException(
          changed.get(opener.id)!.byRestore
            ? "This item was changed by restoring the world after this entry. Undo that restore first, in the history of the world."
            : "This item was changed after this entry; undo the later change first.",
        );
      }
      const changedMembers = await changedSince(tx, group, opener.id);
      const treesLeft = await treesToLeave(tx, opener, group, changedMembers);
      for (const member of group) {
        assertUndoable(member);
        if (treesLeft.has(member.id)) continue;
        const change = changedMembers.get(member.id);
        if (change) {
          throw await memberChanged(entries, member, touched.renames, change);
        }
      }

      const settings = entries.all.filter((e) => e.targetModel === "Project");
      if (settings.length) {
        if (!viewer.isAdmin) {
          assertNoAdminSettings(await entries.read(settings));
        }
        ledger.projectChanged(projectId);
      }
      await lockRestoredPairs(tx, projectId, touched);
      const species = await speciesBeforeUndo(tx, projectId, entries.all);
      // One undone on its own already isn't undone again.
      const undoing = new Set(entries.all.map(({ id }) => id));
      const plan =
        viewer.role === "PLAYER"
          ? NOTHING_UNSHARED
          : await planUnsharing(
              tx,
              entries,
              touched.renames.filter(({ id }) => undoing.has(id)),
            );
      const notices = plan.notices("did");
      for (const { targetModel, targetId } of entries.all) {
        // The undo may remove a field that the previous release added.
        if (targetModel === "ItemType" || targetModel === "EntityFieldSchema") {
          await nameFields(tx, projectId, targetId);
        }
      }
      for await (const part of entries.parts()) {
        const others = part.filter(
          ({ id }) => id !== opener.id && !treesLeft.has(id),
        );
        notices.push(
          ...(await reverseEntries(tx, ledger, others, actor, plan)),
        );
      }
      const [first] = await entries.read([opener]);
      const undone = await reverseEntry(
        tx,
        ledger,
        first!,
        actor,
        plan.unshared,
      );
      notices.push(...undone.notices);
      if (plan.unshared.size) {
        // Those of the undone records are gone already; these are of the
        // records at the ends of a relationship.
        const taken = await stopSharing(tx, projectId, plan.unshared);
        await tx.ledgerEntry.update({
          where: { id: undone.entry.id },
          data: {
            restoreData: json(
              withUnshared(
                undone.replaced ?? emptyRestore(refOf(projectId, opener)),
                plan.unshared,
              ),
            ),
            ...alsoReplaced(undone.rows, taken),
          },
          select: { id: true },
        });
      }
      if (species) await assertUndoKeepsSpecies(tx, projectId, species);
      return { ...undone.entry, notices: [...new Set(notices)] };
    });
  }

  /** How far back the world can be restored. */
  async restoreReach(projectId: string): Promise<Reach> {
    const retained = await this.retainedFilter(projectId);
    return reachOf(this.prisma, projectId, retained);
  }

  /**
   * Restores a world as planned, in one transaction and as one operation of
   * its history. Pause the world first (see pauseWorld). `mark` is the
   * history the plan was made from (see historyMark). `finish` runs last in
   * the transaction. Throws RestoreNeedsConfirming, and changes nothing, when
   * the history went on, or when readers could read something again that
   * isn't in `accepted`.
   */
  async restoreWorld(
    restore: RestoreToWrite & {
      mark: string;
      accepted: ReadonlySet<string>;
      /** Saves, with the restore, what has to follow it (followRestore). */
      finish: (tx: Tx, followUp: RestoreFollowUp) => Promise<void>;
    },
  ): Promise<void> {
    const { projectId, plan } = restore;
    await this.prisma.$transaction(async (tx) => {
      await stopStatementsAfter(tx, TRANSACTION_OPTIONS.timeout);
      await lockWorldForRestore(tx, projectId);
      const project = await tx.project.findUniqueOrThrow({
        where: { id: projectId },
        select: { readOnlySince: true },
      });
      this.entitlements.assertNotReadOnly(project);
      if ((await historyMark(tx, projectId)) !== restore.mark) {
        throw new RestoreNeedsConfirming(null);
      }
      const { written } = await writeRestore(tx, restore);
      await assertUndoFits(tx, projectId, restore.restoreId);
      const goneOrNew = new Set(
        [...plan.changes.values()].flatMap((rows) =>
          [...rows.values()].flatMap(({ before, after }) =>
            before && after ? [] : [String((before ?? after)!.id)],
          ),
        ),
      );
      const gained = await gainedReadings(
        tx,
        this.committed,
        projectId,
        (id) => !goneOrNew.has(id),
      );
      if (gained.some(({ id }) => !restore.accepted.has(id))) {
        throw new RestoreNeedsConfirming(gained);
      }
      const madePrivate = await projectsMadePrivate(tx, new Set([projectId]));
      const hiding = await this.picturesItHides(tx, written);
      await restore.finish(tx, {
        madePrivate: madePrivate.length > 0,
        pictures: hiding.pictures,
        hidingChanged: hiding.changed.has(projectId),
      });
    }, TRANSACTION_OPTIONS);
  }

  /** What follows a saved restore. Doing it twice changes nothing more. */
  async followRestore(
    projectId: string,
    { madePrivate, pictures, hidingChanged }: RestoreFollowUp,
  ): Promise<void> {
    // Players get no news of what a restore changes.
    await this.afterCommit(
      new Set([projectId]),
      madePrivate ? [projectId] : [],
      { everythingIn: projectId },
      { pictures, changed: new Set(hidingChanged ? [projectId] : []) },
      [],
    );
  }

  /** Which records a rename's reference rewrites touch, and how. */
  async planReferenceRewrites(tx: Tx, rename: Rename) {
    return planRenameRewrites(tx, rename);
  }

  /**
   * Rewrites references that used a record's old name, one ledger entry per
   * changed record, all in the rename's operation. The rename already holds
   * the project's rename lock, so no other rename runs; every source a plan
   * names is locked (in a fixed order) before planning again, so an edit
   * that committed in between is seen and never overwritten.
   */
  private async rewriteReferences(
    tx: Tx,
    ledger: LedgerWriter,
    rename: Rename,
    operationId: string | undefined,
  ): Promise<void> {
    // Locked and updated in the order every multi-record write uses (see
    // compareLockOrder), so writes touching the same records rarely
    // deadlock, and are run again when they do. The records the reference
    // index names are locked first; reading the locked text can then find
    // more, which are locked in a second pass in the same order. Locking
    // them all in one pass would mean planning from text not yet locked.
    const { projectId } = rename;
    const targetOf = ({ model, id }: SourceRecord) => ({ model, targetId: id });
    const lock = (sources: readonly SourceRecord[]) =>
      lockRecords(
        tx,
        inLockOrder(
          sources.map((source) => ({ projectId, ...targetOf(source) })),
        ),
      );
    await lock(await this.planReferenceRewrites(tx, rename));
    const plans = await planRenameRewrites(tx, rename);
    await lock(plans);

    const ordered = [...plans].sort((a, b) =>
      compareLockOrder(
        { targetModel: a.model, targetId: a.id },
        { targetModel: b.model, targetId: b.id },
      ),
    );
    for (const batch of inRewriteBatches(ordered)) {
      const snapshots = ledger.enabled
        ? await captureRecords(
            tx,
            batch.map((plan) => ({ projectId, ...targetOf(plan) })),
          )
        : [];
      const before = new Map(batch.map((plan, at) => [plan, snapshots[at]]));
      const applied = await applyRewrites(tx, batch);
      await ledger.recordAll({
        projectId,
        targets: applied.map(targetOf),
        before: applied.map((plan) => before.get(plan) ?? null),
        operationId,
      });
    }
  }

  /** Follow-up work for the projects a committed transaction changed. */
  private async afterCommit(
    touchedProjects: Set<string>,
    madePrivate: string[],
    written: readonly WrittenEntry[] | { everythingIn: string },
    hiding: HidingFound,
    reveals: readonly WorldRecordRevealed[],
    autosavedProjects: ReadonlySet<string> = new Set(),
  ) {
    this.announcePrivate(madePrivate);
    // What readers may see can change with any write, an undo included.
    const changed = new Set([
      ...touchedProjects,
      ...("everythingIn" in written
        ? []
        : written.map((entry) => entry.projectId)),
    ]);
    // Every process drops its cached visibility before the edge cache drops
    // the pictures, so a picture requested in between can't be cached again
    // under the old rules.
    let versionsMoved = true;
    for (const projectId of changed) {
      if (!(await this.visibilityVersions.changed(projectId))) {
        versionsMoved = false;
      }
    }
    if (hiding.pictures.length) {
      this.events.emit(PURGE_IMAGE_CACHE_EVENT, {
        imageIds: hiding.pictures,
      } satisfies PurgeImageCache);
      // A version that didn't move leaves other processes on their cached
      // visibility, which they stop using within MAX_CACHE_AGE_MS; a picture
      // they let the edge cache meanwhile is purged once that has passed.
      if (!versionsMoved) {
        this.events.emit(PURGE_IMAGE_CACHE_EVENT, {
          imageIds: hiding.pictures,
          delayMs: STALE_PICTURE_PURGE_DELAY_MS,
        } satisfies PurgeImageCache);
      }
    }
    // After the versions moved, so a listener that reads for a recipient
    // sees what they see now.
    if ("everythingIn" in written) {
      this.recordChanges.announceWorld(written.everythingIn);
    } else {
      this.recordChanges.announce(written, autosavedProjects);
    }
    for (const reveal of reveals) {
      this.events.emit(WORLD_RECORD_REVEALED_EVENT, reveal);
    }
    for (const projectId of changed) {
      this.schedulePrune(projectId);
      if (autosavedProjects.has(projectId)) {
        this.wikiRevalidation.projectAutosaved(projectId);
      } else {
        this.wikiRevalidation.projectChanged(projectId);
      }
      this.events.emit(WORLD_ACTIVITY_EVENT, {
        projectId,
      } satisfies WorldActivity);
      // The count changes only with what is hidden.
      if (hiding.changed.has(projectId)) {
        await this.refreshHiddenRecordCount(projectId);
      }
    }
  }

  /**
   * The edge-cached pictures a transaction takes from the public, found
   * before it commits so the purge can follow the commit (see afterCommit):
   * those the public could open as committed and can't open as the
   * transaction leaves them, both decided by visiblePictureIds, the rule the
   * image route applies (imageVisibleTo).
   *
   * For each world the transaction wrote history for:
   * - A world that was private before the transaction (as committed) had
   *   nothing cached at the edge, and one without pictures has nothing to
   *   purge.
   * - Only a picture that lost a use can stop being visible, so only these
   *   are compared: pictures whose uses the entries' records changed
   *   (picturesWithChangedUses) and, when the transaction changes something
   *   the public hidden set is computed from (changesWhatIsHidden), the
   *   pictures used by records that became hidden. With neither, the world
   *   is skipped.
   * - Otherwise, under the world's advisory lock, which makes these
   *   comparisons run one world-write at a time, what the public may not
   *   see is read as committed and as the transaction leaves it, and so is
   *   which of those pictures the public may open.
   *
   * Fails closed: if a read fails, every picture of the world is purged,
   * and the failure is logged.
   */
  private async picturesItHides(
    tx: Tx,
    written: readonly WrittenEntry[],
  ): Promise<HidingFound> {
    const pictures: string[] = [];
    const changed = new Set<string>();
    for (const projectId of new Set(written.map((entry) => entry.projectId))) {
      const entries = written.filter((entry) => entry.projectId === projectId);
      try {
        // The rows these entries change are locked by this transaction, so
        // their committed state can't move while it is compared.
        const hidingChanged = await changesWhatIsHidden(
          tx,
          this.committed,
          entries,
        );
        if (hidingChanged) changed.add(projectId);
        // As committed: this transaction may have published the world or
        // added its first picture, but nothing of it was cached before.
        const [world, picture] = await Promise.all([
          this.committed.project.findUnique({
            where: { id: projectId },
            select: { visibility: true },
          }),
          this.committed.image.findFirst({
            where: { projectId },
            select: { id: true },
          }),
        ]);
        if (!world || world.visibility === "PRIVATE" || !picture) continue;
        const worldPictures = () =>
          this.committed.image
            .findMany({ where: { projectId }, select: { id: true } })
            .then((rows) => rows.map((row) => row.id));
        const candidates = await picturesWithChangedUses(
          tx,
          this.committed,
          worldPictures,
          entries,
        );
        if (!hidingChanged && candidates.size === 0) continue;

        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`public-hidden:${projectId}`}))`;
        const [before, after] = hidingChanged
          ? await Promise.all([
              this.loadPublicHidden(this.committed, projectId),
              this.loadPublicHidden(tx, projectId),
            ])
          : await this.loadPublicHidden(tx, projectId).then(
              (same) => [same, same] as const,
            );
        if (hidingChanged) {
          for (const id of await this.picturesUsedBy(
            projectId,
            becameHidden(before, after),
          )) {
            candidates.add(id);
          }
        }
        if (candidates.size === 0) continue;
        const [openBefore, openAfter] = await Promise.all([
          visiblePictureIds(
            this.committed,
            projectId,
            Visibility.of("public", before),
            [...candidates],
          ),
          visiblePictureIds(tx, projectId, Visibility.of("public", after), [
            ...candidates,
          ]),
        ]);
        pictures.push(...[...openBefore].filter((id) => !openAfter.has(id)));
      } catch (err) {
        this.logger.error(
          `Couldn't tell which pictures a change hid in world ${projectId}; purging all of its pictures`,
          err instanceof Error ? err.stack : String(err),
        );
        changed.add(projectId);
        const all = await tx.image.findMany({
          where: { projectId },
          select: { id: true },
        });
        pictures.push(...all.map((image) => image.id));
      }
    }
    return { pictures, changed };
  }

  /**
   * What a transaction makes readable to players who couldn't read it before
   * (see findReveals), found before it commits and announced after. The
   * person who made the change isn't told about it. A failed read of the
   * committed state is logged and announces nothing: it must not refuse the
   * change.
   */
  private async recordsItReveals(
    tx: Tx,
    written: readonly WrittenEntry[],
    hiding: HidingFound,
    audit: AuditContext | undefined,
  ): Promise<WorldRecordRevealed[]> {
    const actor = audit ? actorUserId(audit) : null;
    const reveals: WorldRecordRevealed[] = [];
    for (const projectId of new Set(written.map((entry) => entry.projectId))) {
      try {
        const found = await findReveals(
          tx,
          this.committed,
          projectId,
          written.filter((entry) => entry.projectId === projectId),
          hiding.changed.has(projectId),
        );
        for (const { recipientUserIds, recordIds, revealedIds } of found) {
          const recipients = recipientUserIds.filter((id) => id !== actor);
          if (!recipients.length) continue;
          reveals.push({
            projectId,
            recipientUserIds: recipients,
            actorUserId: actor,
            recordIds,
            revealedIds,
          });
        }
      } catch (err) {
        // A failure in the transaction itself, such as a deadlock, has
        // aborted it, so nothing would be saved: the caller must know.
        await tx.$queryRaw`SELECT 1`.catch(() => {
          throw err;
        });
        this.logger.error(
          `Couldn't tell what a change revealed to players in world ${projectId}`,
          err instanceof Error ? err.stack : String(err),
        );
      }
    }
    return reveals;
  }

  /**
   * The pictures records used as committed: their gallery pictures, the
   * pictures of maps of them (a place), and the pictures their text
   * mentions, as visiblePictureIds counts uses.
   */
  private async picturesUsedBy(
    projectId: string,
    recordIds: string[],
  ): Promise<string[]> {
    if (recordIds.length === 0) return [];
    const rows = await this.committed.$queryRaw<{ id: string }[]>`
      WITH used_text AS (
        SELECT concat_ws(' ', summary, description, backstory,
                         "imageUrl") AS text
        FROM entities WHERE id = ANY(${recordIds}::text[])
        UNION ALL
        SELECT content FROM lore_articles WHERE id = ANY(${recordIds}::text[])
        UNION ALL
        SELECT description FROM timeline_events
        WHERE id = ANY(${recordIds}::text[])
        UNION ALL
        SELECT description FROM eras WHERE id = ANY(${recordIds}::text[])
        UNION ALL
        SELECT concat_ws(' ', description, content) FROM scenes
        WHERE id = ANY(${recordIds}::text[])
        UNION ALL
        SELECT description FROM plot_points
        WHERE id = ANY(${recordIds}::text[])
      )
      SELECT i.id FROM images i
      WHERE i."projectId" = ${projectId} AND (
        EXISTS (SELECT 1 FROM entity_images g
                WHERE g."imageId" = i.id
                  AND g."entityId" = ANY(${recordIds}::text[]))
        OR EXISTS (SELECT 1 FROM maps m
                   WHERE m."imageId" = i.id
                     AND m."locationId" = ANY(${recordIds}::text[]))
        OR EXISTS (SELECT 1 FROM used_text t
                   WHERE strpos(coalesce(t.text, ''), i.id) > 0))`;
    return rows.map((row) => row.id);
  }

  /** What the public may not see in a world, read through `db`, uncached. */
  protected loadPublicHidden(db: Tx, projectId: string): Promise<StoryCutoff> {
    return loadHiddenForReader(db, projectId, PUBLIC_READER, {
      uncached: true,
    });
  }

  /**
   * Stores how many entities the public may not see (secret ones and those
   * the story cutoff hides), so the worlds directory counts and sorts by
   * what readers can see. Awaited after the commit, so a directory read
   * that follows a write sees the new number; a failure is logged and
   * doesn't undo the committed write.
   *
   * Refreshes for one project queue on an advisory lock and read the records
   * after taking it, so two overlapping commits can't store a count computed
   * from the older state last.
   */
  private async refreshHiddenRecordCount(projectId: string) {
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hidden-count:${projectId}`}))`;
        const project = await tx.project.findUnique({
          where: { id: projectId },
          select: { hiddenRecordCount: true },
        });
        if (!project) return;
        const hidden = (
          await loadHiddenForReader(tx, projectId, PUBLIC_READER, {
            uncached: true,
          })
        ).entities.size;
        if (hidden !== project.hiddenRecordCount) {
          // In SQL, since a Prisma update would also set updatedAt. Saving
          // a record doesn't change the project's updatedAt, and a change
          // only when the record is hidden would tell a player, who reads
          // updatedAt, that a save hid or revealed something.
          await tx.$executeRaw`UPDATE projects SET "hiddenRecordCount" = ${hidden} WHERE id = ${projectId}`;
        }
      });
    } catch (err) {
      this.logger.warn(
        `Hidden record count refresh failed: ${(err as Error).message}`,
      );
    }
  }

  private schedulePrune(projectId: string) {
    this.pruneForProject(projectId).catch((err: Error) =>
      this.logger.warn(`Ledger prune failed: ${err.message}`),
    );
  }

  /**
   * Prunes every project that has history. Writes already prune their own
   * project; this catches projects nobody has written to, whose entries age
   * out of the window without a write to trigger it. One project at a time,
   * so a failure in one is logged and the rest still run.
   */
  async pruneAllProjects(): Promise<{ projects: number; pruned: number }> {
    const projects = await this.prisma.ledgerEntry.findMany({
      distinct: ["projectId"],
      select: { projectId: true },
    });
    let pruned = 0;
    for (const { projectId } of projects) {
      try {
        pruned += await this.pruneForProject(projectId);
      } catch (err) {
        this.logger.warn(
          `Ledger prune failed for project ${projectId}: ${(err as Error).message}`,
        );
      }
    }
    return { projects: projects.length, pruned };
  }

  /**
   * Deletes the entries the plan no longer keeps (see retainedFilter). Keyed
   * on the oldest kept entry, so concurrent runs are safe: entries written
   * meanwhile are newer and kept, and a second run finds nothing to delete.
   * Reads already hide these entries, so how promptly this runs affects
   * storage, not what users see.
   */
  async pruneForProject(projectId: string) {
    let retained: Prisma.LedgerEntryWhereInput | null;
    try {
      retained = await this.retainedFilter(projectId);
    } catch (err) {
      if (err instanceof NotFoundException) return 0;
      throw err;
    }
    if (!retained) return 0;
    // A preview needs the entries that it was worked out from. It is open for
    // a day at most.
    const restoring = await this.prisma.worldRestore.count({
      where: {
        projectId,
        status: { in: ["PLANNING", "READY", "APPLYING"] },
        expiresAt: { gt: new Date() },
      },
    });
    if (restoring) return 0;
    const where = { projectId, NOT: retained };
    const pruned = await this.prisma.$transaction(async (tx) => {
      const { _max: newest } = await tx.ledgerEntry.aggregate({
        where,
        _max: { sequence: true },
      });
      if (newest.sequence === null) return 0;
      // A sitting that is kept can be older than entries that are deleted, so
      // the oldest entry left doesn't show from when the history has no gap.
      // Nor do the entries left show any more which of them are from an
      // earlier release that ran again.
      await tx.$executeRaw`
        UPDATE "projects" SET "historyCompleteFrom" = GREATEST(
          "historyCompleteFrom", ${newest.sequence}, (
            SELECT max("sequence") FROM (
              SELECT *, ${NEWEST_VERSION} AS "newestVersion"
              FROM "ledger_entries" WHERE "projectId" = ${projectId}
            ) e WHERE ${IS_OF_RETURNED_RELEASE}))
         WHERE "id" = ${projectId}`;
      return (await tx.ledgerEntry.deleteMany({ where })).count;
    });
    if (pruned > 0) {
      this.logger.log(
        `Pruned ${pruned} ledger entries for project ${projectId}`,
      );
    }
    return pruned;
  }
}

/**
 * A restore that the author has to confirm again. `gained` is what readers
 * could read again; null when the world was changed since the preview.
 */
export class RestoreNeedsConfirming extends Error {
  constructor(readonly gained: GainedReading[] | null) {
    super("The restore has to be confirmed again");
  }
}

/** Emitted after commit when a project goes from public or unlisted to private. */
export const PROJECT_MADE_PRIVATE_EVENT = "project.made-private";
export interface ProjectMadePrivate {
  projectId: string;
}

/**
 * Projects this transaction moved from public or unlisted to private, read
 * just before it commits. Its own Project history entries (found by the
 * transaction id each entry records) hold each project's view before the
 * first of them; the row holds the visibility it is about to commit.
 */
async function projectsMadePrivate(
  tx: Tx,
  changedProjects: Set<string>,
): Promise<string[]> {
  if (changedProjects.size === 0) return [];
  // Filtered by project first, so the (projectId, xactId) index serves it.
  const entries = await tx.$queryRaw<
    { targetId: string; beforeData: unknown }[]
  >`SELECT "targetId", "beforeData" FROM ledger_entries
     WHERE "projectId" = ANY(${[...changedProjects]})
       AND "xactId" = pg_current_xact_id()::text::bigint
       AND "xactStartedAt" = transaction_timestamp()::timestamptz(3)
       AND "targetModel" = 'Project'
     ORDER BY sequence`;
  const before = new Map<string, unknown>();
  for (const { targetId, beforeData } of entries) {
    if (before.has(targetId)) continue;
    const view = beforeData as { visibility?: unknown } | null;
    before.set(targetId, view?.visibility);
  }
  const madePrivate: string[] = [];
  for (const [projectId, visibility] of before) {
    if (visibility === undefined || visibility === "PRIVATE") continue;
    const now = await tx.project.findUnique({
      where: { id: projectId },
      select: { visibility: true },
    });
    if (now?.visibility === "PRIVATE") madePrivate.push(projectId);
  }
  return madePrivate;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Entries strictly after `entry` in (createdAt, sequence) order. */
function newerThan(entry: {
  createdAt: Date;
  sequence: bigint;
}): Prisma.LedgerEntryWhereInput {
  return {
    OR: [
      { createdAt: { gt: entry.createdAt } },
      { createdAt: entry.createdAt, sequence: { gt: entry.sequence } },
    ],
  };
}

/** Entries strictly before `entry` in (createdAt, sequence) order. */
function olderThan(entry: {
  createdAt: Date;
  sequence: bigint;
}): Prisma.LedgerEntryWhereInput {
  return {
    OR: [
      { createdAt: { lt: entry.createdAt } },
      { createdAt: entry.createdAt, sequence: { lt: entry.sequence } },
    ],
  };
}

/**
 * A snapshot without its top-level `pronouns` key, the character's built-in
 * field in an entity's flat view. Nested values (a custom field that happens
 * to be called "pronouns") are kept.
 */
function withoutPronouns(snapshot: unknown): unknown {
  if (snapshot === null || typeof snapshot !== "object") return snapshot;
  if (Array.isArray(snapshot)) return snapshot;
  return omit(snapshot as Record<string, unknown>, "pronouns");
}

/** Rebuilds the reference index of those of the records that hold links. */
async function reindexAll(
  tx: Tx,
  projectId: string,
  targets: readonly LedgerTarget[],
): Promise<void> {
  for (const model of new Set(targets.map((target) => target.model))) {
    if (!isSourceModel(model)) continue;
    const ids = targets.flatMap((target) =>
      target.model === model ? [target.targetId] : [],
    );
    await reindexSources(tx, projectId, model, ids);
  }
}

/** A write renamed the record when its name changed other than by case. */
async function renameOf(
  tx: Tx,
  input: LedgerRecordInput,
  priorNames: Map<string, string | null>,
): Promise<Rename | null> {
  if (input.operation !== "UPDATE" || !isRenameableModel(input.model)) {
    return null;
  }
  const key = `${input.model}:${input.targetId}`;
  if (!priorNames.has(key)) return null;
  const from = priorNames.get(key) ?? null;
  priorNames.delete(key);
  const to = await nameOf(tx, input.model, input.targetId);
  if (from === null || to === null || referenceKey(from) === referenceKey(to)) {
    return null;
  }
  return {
    projectId: input.projectId,
    model: input.model,
    targetId: input.targetId,
    from,
    to,
  };
}

/** A player who undoes a change, and the characters they play. */
export interface UndoingPlayer {
  userId: string;
  ownCharacterIds: ReadonlySet<string>;
}

/**
 * The entries a plan's limits count. All entries of a restore count as its
 * first one, which opens their operation, or a large restore would push the
 * rest of the history out. They are kept as long as that one is.
 */
export const COUNTED = {
  OR: [{ restoreId: null }, { batch: true }],
} satisfies Prisma.LedgerEntryWhereInput;

/** What the history never shows of an entry. */
const ENTRY_OMIT = {
  restoreData: true,
  sittingOpenedAt: true,
  replacedRows: true,
  rowsVersion: true,
  restoreId: true,
  importId: true,
} as const;

/**
 * Adds the earlier and later values to a page of entries, the newest first,
 * until the page holds worldLimits.historyPageBytes of them. An entry that
 * doesn't fit gets only its record's name and type, or with `named` false
 * nothing; findById has all of it.
 */
async function withValues<T extends { id: string }>(
  db: Tx,
  entries: readonly T[],
  { named }: { named: boolean },
): Promise<
  Array<
    T & {
      beforeData: Prisma.JsonValue | null;
      afterData: Prisma.JsonValue | null;
    }
  >
> {
  if (!entries.length) return [];
  const brief = (column: string) =>
    Prisma.raw(`CASE WHEN jsonb_typeof("${column}") = 'object' THEN
      jsonb_strip_nulls(jsonb_build_object(
        'name', left("${column}"->>'name', 500),
        'title', left("${column}"->>'title', 500),
        'type', left("${column}"->>'type', 500))) END AS "${column}"`);
  const rows = await db.$queryRaw<
    {
      id: string;
      bytes: number;
      beforeData: Prisma.JsonValue | null;
      afterData: Prisma.JsonValue | null;
    }[]
  >`
    SELECT "id", ${brief("beforeData")}, ${brief("afterData")},
      coalesce(octet_length("beforeData"::text), 0)
        + coalesce(octet_length("afterData"::text), 0) AS "bytes"
    FROM "ledger_entries" WHERE "id" = ANY(${entries.map(({ id }) => id)})`;
  const briefly = new Map(rows.map((row) => [row.id, row]));
  let room = worldLimits.historyPageBytes;
  const fitting = entries.flatMap(({ id }) => {
    const bytes = briefly.get(id)?.bytes ?? 0;
    if (bytes > room) return [];
    room -= bytes;
    return [id];
  });
  const whole = new Map(
    (
      await db.ledgerEntry.findMany({
        where: { id: { in: fitting } },
        select: { id: true, beforeData: true, afterData: true },
      })
    ).map((row) => [row.id, row]),
  );
  return entries.map((entry) => {
    const values =
      whole.get(entry.id) ?? (named ? briefly.get(entry.id) : undefined);
    return {
      ...entry,
      beforeData: values?.beforeData ?? null,
      afterData: values?.afterData ?? null,
    };
  });
}

/** What describe reads of an entry besides what describeEntry does. */
interface ListedEntry {
  id: string;
  targetModel: string;
  targetId: string;
  operationId: string | null;
  undoneByEntryId: string | null;
  actorUserId: string | null;
  contributorUserIds: string[];
  batch: boolean;
  /** Set only where the reader may know of it. */
  restoreId?: string | null;
}

const RESTORE_SUMMARY = "Restored the world to an earlier moment";

/** An entry as the history shows it. */
type Described<T> = Omit<T, "restoreId"> &
  EntryDescription &
  EntryPeople &
  EntryTexts &
  Pick<HistoryEntry, "restore" | "canRestoreBefore" | "undoing">;

export interface EntryPeople {
  /** The person who made the entry or opened the sitting. */
  person: HistoryPerson | null;
  /** Everyone whose changes the entry holds. */
  contributors: HistoryPerson[];
}

export interface EntryTexts {
  restorableTexts: HistoryText[];
}

function withoutRepeats(ids: readonly (string | null)[]): string[] {
  return [...new Set(ids.filter((id): id is string => id !== null))];
}

/** Everyone whose changes an entry holds; none when nobody was recorded. */
function writersOf(
  entry: Pick<ListedEntry, "actorUserId" | "contributorUserIds">,
): string[] {
  return entry.contributorUserIds.length
    ? entry.contributorUserIds
    : withoutRepeats([entry.actorUserId]);
}

/** Refuses a caller's mistake: a sitting is one text's plain update. */
function assertCanBeSitting(
  input: LedgerRecordInput,
  inOperation: boolean,
): void {
  if (
    input.operation !== "UPDATE" ||
    !input.before ||
    !canHaveSittings(input.model) ||
    inOperation ||
    input.operationId !== undefined ||
    input.opensOperation
  ) {
    throw new Error(
      `This ${input.operation} of ${input.model} ${input.targetId} can't be part of a sitting`,
    );
  }
}

/**
 * Extends the record's newest entry with an automatic save and returns its
 * id, or returns null when the save starts a new entry. The caller holds the
 * record's lock, so no other write or undo of it runs meanwhile.
 *
 * The entry then reads as one change from before its first save to after this
 * one. It takes this transaction's id, by which the work after the commit and
 * incremental exports find what changed.
 *
 * Comparing the record with what the entry left catches every change in
 * between that wrote no entry for this record, such as a deleted tag's: undo
 * would otherwise attribute it to the sitting and reverse it.
 */
async function extendSitting(
  tx: Tx,
  input: LedgerRecordInput,
  save: {
    before: RecordSnapshot;
    after: RecordSnapshot;
    beforeView: Record<string, unknown> | null;
    afterView: Record<string, unknown> | null;
    writers: string[];
    now: Date;
  },
): Promise<string | null> {
  const newest = await tx.ledgerEntry.findFirst({
    where: {
      projectId: input.projectId,
      targetModel: input.model,
      targetId: input.targetId,
    },
    orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
    omit: { rowsVersion: false, rowsXactId: false, xactId: false },
  });
  if (
    !newest ||
    !isOpenSitting(newest, save.now) ||
    !sameView(newest.afterData, save.beforeView) ||
    removesMostOfAText(save.beforeView, save.afterView)
  ) {
    return null;
  }
  const original = stateBefore(restoreOf(newest)!, save.before);
  const transaction = await currentTransaction(tx);
  const { count } = await tx.ledgerEntry.updateMany({
    where: { id: newest.id },
    data: {
      afterData: json(save.afterView),
      restoreData: restoreDataFor(
        "UPDATE",
        original,
        newest.beforeData as Record<string, unknown> | null,
        save.after,
      ),
      contributorUserIds: withoutRepeats([
        ...newest.contributorUserIds,
        ...save.writers,
      ]),
      lastChangedAt: save.now,
      ...transaction,
      ...(hasAllRows(newest)
        ? {
            ...rowsOfChange("UPDATE", original, save.after),
            rowsXactId: transaction.xactId,
          }
        : UNKNOWN_ROWS),
    },
  });
  // Zero when retention deleted the entry just now.
  return count === 1 ? newest.id : null;
}

function refOf(
  projectId: string,
  entry: { targetModel: string; targetId: string },
) {
  return {
    projectId,
    model: entry.targetModel as LedgerModel,
    targetId: entry.targetId,
  };
}

/**
 * The order a transaction locks several records in: an era's events before
 * the era, then by id. Every write that locks an era and its events (event
 * edits that grow an era, era moves and deletes) takes them in this order,
 * so two such transactions never wait on each other in a cycle.
 */
const LOCK_RANK: Partial<Record<string, number>> = { Era: 1 };

export function compareLockOrder(
  a: { targetModel: string; targetId: string },
  b: { targetModel: string; targetId: string },
): number {
  return (
    (LOCK_RANK[a.targetModel] ?? 0) - (LOCK_RANK[b.targetModel] ?? 0) ||
    a.targetModel.localeCompare(b.targetModel) ||
    (a.targetId < b.targetId ? -1 : a.targetId > b.targetId ? 1 : 0)
  );
}

/** What an undo can change story facts, conditions, or outcomes with. */
const USES_FACTS: ReadonlySet<string> = new Set([
  "Quest",
  "Conversation",
  "StoryFact",
]);

function inLockOrder<Ref extends LedgerTarget>(refs: readonly Ref[]): Ref[] {
  return [...refs].sort((a, b) =>
    compareLockOrder(
      { targetModel: a.model, targetId: a.targetId },
      { targetModel: b.model, targetId: b.targetId },
    ),
  );
}

/** What an undo needs to lock, and the renames among its entries. */
interface TouchedByUndo {
  /** By "Model:id". */
  records: Map<string, LedgerTarget & { projectId: string }>;
  /**
   * The two ends of each membership, and of each relationship with a meaning,
   * that it writes back, by "source:target".
   */
  pairs: Map<string, [source: string, target: string]>;
  legacyMemberships: LegacyMemberships[];
  renames: RenameEntry[];
  /** The story facts it changes, and whether it writes words of any. */
  factIds: string[];
  usesFacts: boolean;
}

async function touchedByUndo(
  tx: Tx,
  entries: EntriesToUndo,
): Promise<TouchedByUndo> {
  const { projectId } = entries.opener;
  const touched: TouchedByUndo = {
    records: new Map(),
    pairs: new Map(),
    legacyMemberships: [],
    renames: [],
    factIds: [],
    usesFacts: entries.all.some(({ targetModel }) =>
      USES_FACTS.has(targetModel),
    ),
  };
  const add = (model: LedgerModel, targetId: string) =>
    touched.records.set(`${model}:${targetId}`, { projectId, model, targetId });
  for await (const part of entries.parts()) {
    for (const entry of part) {
      const { restore } = entry;
      add(entry.targetModel as LedgerModel, entry.targetId);
      // An undo locks the conversations of the cards it puts back as a
      // flowchart change does, so that deleting one at the same time is
      // either seen by the undo's checks or refused because the card uses it.
      if (entry.targetModel === "Quest") {
        for (const { conversationId } of restore?.rows.questNode ?? []) {
          if (conversationId) add("Conversation", String(conversationId));
        }
      }
      // The facts of the conditions and outcomes it puts back, for the same
      // reason.
      for (const { factId } of restore?.rows.storyFactUse ?? []) {
        add("StoryFact", String(factId));
      }
      if (entry.targetModel === "StoryFact") {
        touched.factIds.push(entry.targetId);
      }
      for (const id of relationshipEnds(restore)) add("Entity", id);
      if (isLegacyMembershipEdit(entry, restore)) {
        touched.legacyMemberships.push(legacyMembershipsOf(entry, restore!));
      }
      for (const row of restoredRelationships(entry, restore)) {
        const source = String(row.sourceEntityId);
        const target = String(row.targetEntityId);
        touched.pairs.set(`${source}:${target}`, [source, target]);
      }
    }
    // Whether a grant goes back depends on the history of the record it is
    // about, so no undo there may run until this one has committed.
    const shared = await recordsSharedAgain(
      tx,
      projectId,
      part.map(({ restoreData }) => restoreData),
    );
    for (const { model, targetId } of shared) add(model, targetId);
    touched.renames.push(...renamesIn(part));
  }
  // A fact's earlier name is written into everything that uses it.
  for (const holder of await holdersOf(tx, touched.factIds)) {
    add(holder.targetModel, holder.targetId);
  }
  return touched;
}

function assertUndoable(
  entry: Pick<
    UndoMember,
    "operation" | "undoneByEntryId" | "reversible" | "restoreId"
  >,
): void {
  if (entry.restoreId) {
    throw new BadRequestException(
      "This is part of restoring the world to an earlier moment. Undo the whole restore from the History page.",
    );
  }
  if (entry.operation === "UNDO") {
    throw new BadRequestException("An undo can't itself be undone.");
  }
  if (entry.undoneByEntryId) {
    throw new ConflictException(ALREADY_UNDONE);
  }
  if (!entry.reversible) {
    throw new BadRequestException(
      "This change can't be undone. It was recorded before undo was available, or it is a project creation.",
    );
  }
}

/** What a member of an operation changed, for conflict messages. */
function describe(entry: EntryRow): string | null {
  const view = (entry.afterData ?? entry.beforeData) as Record<
    string,
    unknown
  > | null;
  const name = view?.name ?? view?.title;
  return typeof name === "string" && name ? `"${name}"` : null;
}

/**
 * The ids of those of the entries whose record changed after them, other than
 * by entries of the operation. Entries written in the same millisecond share
 * a createdAt, so the order is (createdAt, sequence). A change to a tree that
 * the undo of its operation left out (see treesToLeave) doesn't count: it can
 * never be undone, and would keep every change before it from being undone.
 */
async function changedSince(
  tx: Tx,
  entries: readonly UndoMember[],
  operationId: string | null,
): Promise<ReadonlyMap<string, LaterChange>> {
  if (!entries.length) return new Map();
  const isLater = (a: PlaceInHistory, b: PlaceInHistory) =>
    a.createdAt.getTime() === b.createdAt.getTime()
      ? a.sequence > b.sequence
      : a.createdAt > b.createdAt;
  const oldest = entries.reduce((a, b) => (isLater(a, b) ? b : a));
  const keyOf = (entry: { targetModel: string; targetId: string }) =>
    `${entry.targetModel}:${entry.targetId}`;
  type Change = PlaceInHistory & { id: string; restoreId: string | null };
  const later = new Map<string, Change[]>();
  const targetIds = [...new Set(entries.map((entry) => entry.targetId))];
  const targetModels = [...new Set(entries.map((entry) => entry.targetModel))];
  for (const ids of inBatches(targetIds)) {
    const changes = await tx.ledgerEntry.findMany({
      where: {
        projectId: oldest.projectId,
        // Named for the index on (projectId, targetModel, targetId).
        targetModel: { in: targetModels },
        targetId: { in: ids },
        operation: { not: "UNDO" },
        undoneByEntryId: null,
        AND: [
          newerThan(oldest),
          ...(operationId
            ? [
                {
                  OR: [
                    { operationId: null },
                    { operationId: { not: operationId } },
                  ],
                },
              ]
            : []),
        ],
      },
      select: {
        id: true,
        restoreId: true,
        targetModel: true,
        targetId: true,
        createdAt: true,
        sequence: true,
        operationId: true,
      },
      orderBy: [{ createdAt: "asc" }, { sequence: "asc" }],
    });
    const undone = await undoneOperations(
      tx,
      changes.filter(({ targetModel }) => targetModel === "TreeLayout"),
    );
    for (const change of changes) {
      if (change.operationId && undone.has(change.operationId)) continue;
      const known = later.get(keyOf(change));
      if (known) known.push(change);
      else later.set(keyOf(change), [change]);
    }
  }
  const found = new Map<string, LaterChange>();
  const restored: RestoredSince[] = [];
  for (const entry of entries) {
    const changes = (later.get(keyOf(entry)) ?? []).filter((change) =>
      isLater(change, entry),
    );
    const [first] = changes;
    if (!first) continue;
    const last = changes.at(-1)!;
    found.set(entry.id, { byRestore: last.restoreId !== null });
    if (first.restoreId && last.restoreId && first !== last) {
      restored.push({
        entryId: entry.id,
        model: entry.targetModel as LedgerModel,
        first: first.id,
        last: last.id,
        isPair: changes.length === 2,
      });
    }
  }
  for (const entryId of await takenBackAgain(tx, restored)) {
    found.delete(entryId);
  }
  return found;
}

/** What changed a record after an entry. */
interface LaterChange {
  /** The newest change is a restore of the world. */
  byRestore: boolean;
}

/** An entry with the first and the last change of its record since, both restores. */
interface RestoredSince {
  entryId: string;
  model: LedgerModel;
  first: string;
  last: string;
  /** Nothing else changed the record since. */
  isPair: boolean;
}

/**
 * Of these entries, those whose record was changed by a restore of the world
 * that was undone: the last restore left it as the entry did. Who knows its
 * secrets can differ, which an undo leaves as it is.
 */
async function takenBackAgain(
  tx: Tx,
  restored: readonly RestoredSince[],
): Promise<string[]> {
  const same: string[] = [];
  const lefts = new Map<string, string | null>();
  for (const ids of inBatches(
    restored.flatMap(({ entryId, last }) => [entryId, last]),
  )) {
    const rows = await tx.$queryRaw<{ id: string; left: string | null }[]>`
      SELECT "id", "replacedRows"->>'left' AS "left" FROM "ledger_entries"
      WHERE "id" = ANY(${ids}::text[])`;
    for (const { id, left } of rows) lefts.set(id, left);
  }
  const withoutDigest: RestoredSince[] = [];
  for (const each of restored) {
    const was = lefts.get(each.entryId) ?? undefined;
    const is = lefts.get(each.last) ?? undefined;
    if (!isComparable(was) || !isComparable(is)) withoutDigest.push(each);
    else if (was === is) same.push(each.entryId);
  }

  // An entry of an earlier release, or a record that is gone.
  const contentOf = (view: unknown) => {
    if (!view) return canonical(null);
    return canonical(omit(view as Record<string, unknown>, "knownBy"));
  };
  for (const some of inRewriteBatches(withoutDigest)) {
    const read = await tx.ledgerEntry.findMany({
      where: { id: { in: some.flatMap(({ first, last }) => [first, last]) } },
      select: { id: true, beforeData: true, afterData: true },
    });
    const byId = new Map(read.map((entry) => [entry.id, entry]));
    for (const { entryId, model, first, last, isPair } of some) {
      const [one, other] = [byId.get(first), byId.get(last)];
      const isSame = contentOf(one?.beforeData) === contentOf(other?.afterData);
      // Views that leave out other parts say enough only when the second
      // restore takes back just what the first one changed.
      const isCertain =
        !hasPartialViews(model) ||
        (isPair && contentOf(one?.afterData) === contentOf(other?.beforeData));
      if (isSame && isCertain) same.push(entryId);
    }
  }
  return same;
}

/** Which of the operations that these entries belong to have been undone. */
async function undoneOperations(
  tx: Tx,
  entries: readonly { operationId: string | null }[],
): Promise<ReadonlySet<string>> {
  const operationIds = new Set(
    entries.flatMap(({ operationId }) => operationId ?? []),
  );
  const undone = new Set<string>();
  for (const ids of inBatches([...operationIds])) {
    // The first entry of an operation has its id.
    const openers = await tx.ledgerEntry.findMany({
      where: { id: { in: ids }, undoneByEntryId: { not: null } },
      select: { id: true },
    });
    for (const { id } of openers) undone.add(id);
  }
  return undone;
}

/**
 * The changes to trees that the undo of a dropped card leaves out: the record
 * was created with a place in a tree that authors arranged further since, or
 * that is gone. The tree keeps its other cards where they are now, and the
 * dropped card goes with its record. Any other operation is undone whole or
 * not at all.
 */
async function treesToLeave(
  tx: Tx,
  opener: UndoMember,
  group: readonly UndoMember[],
  changed: ReadonlyMap<string, LaterChange>,
): Promise<ReadonlySet<string>> {
  if (opener.targetModel !== "Entity" || opener.operation !== "CREATE") {
    return new Set();
  }
  const trees = group.filter(({ targetModel }) => targetModel === "TreeLayout");
  if (!trees.length) return new Set();
  const stored = await existingRecords(
    tx,
    "TreeLayout",
    trees.map(({ targetId }) => targetId),
  );
  return new Set(
    trees
      .filter(({ id, targetId }) => changed.has(id) || !stored.has(targetId))
      .map(({ id }) => id),
  );
}

/** Why an undo is refused when a member of the operation changed since. */
async function memberChanged(
  entries: EntriesToUndo,
  member: UndoMember,
  renames: readonly RenameEntry[],
  { byRestore }: LaterChange,
): Promise<ConflictException> {
  const [stored] = await entries.read([member]);
  const name = stored ? describe(stored) : null;
  if (byRestore) {
    return new ConflictException(
      `This change can't be undone: ${name ?? "a record it changed"} was changed by restoring the world after it. Undo that restore first, in the history of the world.`,
    );
  }
  return new ConflictException(
    isRename(entries, renames)
      ? `This rename can't be undone: ${name ?? "a record it updated"} changed after the rename, so its links can't be put back safely. Undo that change first.`
      : `This change can't be undone: ${name ?? "a record it changed"} changed after it. Undo that change first.`,
  );
}

/**
 * Whether an operation is a rename and the reference rewrites that follow it,
 * for its undo's conflict message, or another multi-record change such as an
 * era move or an MCP write call. An MCP call whose only change is a rename
 * (its other entries are the rewrites) counts as a rename.
 */
function isRename(
  { opener, group }: EntriesToUndo,
  renames: readonly RenameEntry[],
): boolean {
  const renaming = new Set(renames.map(({ id }) => id));
  if (!renaming.has(opener.id)) return false;
  // In an MCP call, every other entry must be a rewrite: an update that
  // renames nothing.
  return (
    !opener.batch ||
    group.every((m) => m.operation === "UPDATE" && !renaming.has(m.id))
  );
}

function nameOfView(data: unknown): string | null {
  const view = data as Record<string, unknown> | null;
  return typeof view?.name === "string" ? view.name : null;
}

/**
 * Whether an entry is only a rewrite of links that a rename from `from` to
 * `to` made (see planRenameRewrites): it updates a record that holds links,
 * and every value that differs is text that, with each link to either name
 * written the same, reads the same before and after. Any other change, or a
 * change to a record that holds no links, is not part of the rename.
 */
function isLinkRewrite(
  entry: { targetModel: string; beforeData: unknown; afterData: unknown },
  rename: { from: string; to: string },
  prefixes: ProjectPrefixes,
): boolean {
  if (!isSourceModel(entry.targetModel)) return false;
  const before = entry.beforeData as Record<string, unknown> | null;
  const after = entry.afterData as Record<string, unknown> | null;
  if (!before || !after) return false;
  const names = new Set([referenceKey(rename.from), referenceKey(rename.to)]);
  // Each link to either name reads "[[@]]", keeping its shown text.
  const sameLinks = (text: string) =>
    text.replace(LINK, (link: string, target: string, shown = "") =>
      names.has(interpret(target, prefixes).key) ? `[[@${shown}]]` : link,
    );
  const normalized = (value: unknown): unknown =>
    typeof value === "string"
      ? sameLinks(value)
      : Array.isArray(value)
        ? value.map(normalized)
        : value;
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  let changed = false;
  for (const key of keys) {
    const was = JSON.stringify(before[key] ?? null);
    const is = JSON.stringify(after[key] ?? null);
    if (was === is) continue;
    changed = true;
    if (
      JSON.stringify(normalized(before[key] ?? null)) !==
      JSON.stringify(normalized(after[key] ?? null))
    ) {
      return false;
    }
  }
  return changed;
}

/**
 * Reverses the entries in the order given, like reverseEntry does one after
 * the other. Neighbours that each put back only texts of another record, such
 * as the links that a rename rewrote, are reversed together. Resolves to
 * what reverseEntry tells about grants that stay gone.
 */
async function reverseEntries(
  tx: Tx,
  ledger: LedgerWriter,
  entries: readonly PlacedEntry[],
  actor: AuditContext,
  plan: UnsharingPlan,
): Promise<string[]> {
  const notices: string[] = [];
  let next = 0;
  for (const batch of inRewriteBatches(entries)) {
    const end = next + batch.length;
    while (next < end) {
      const records = new Set<string>();
      const alike: PlacedEntry[] = [];
      for (const entry of entries.slice(next, end)) {
        const key = `${entry.targetModel}:${entry.targetId}`;
        if (records.has(key) || !mayRestoreTexts(entry)) break;
        records.add(key);
        alike.push(entry);
      }
      const reversed = await reverseTextChanges(tx, alike, actor, plan);
      next += reversed;
      if (reversed < alike.length || alike.length === 0) {
        const undone = await reverseEntry(
          tx,
          ledger,
          entries[next]!,
          actor,
          plan.unshared,
        );
        notices.push(...undone.notices);
        next += 1;
      }
    }
  }
  return notices;
}

function mayRestoreTexts(entry: EntryRow): boolean {
  if (entry.operation !== "UPDATE" || !isSourceModel(entry.targetModel)) {
    return false;
  }
  const restore = restoreOf(entry);
  return (
    restore !== null &&
    mayDifferOnlyInText(
      restore,
      entry.afterData as Record<string, unknown> | null,
    )
  );
}

/**
 * Reverses the first of the entries, each about another record, up to the
 * first whose record now differs from its earlier state in more than texts.
 * That one needs the checks of reverseEntry, for example that a place it
 * names still exists. Resolves to how many were reversed.
 */
async function reverseTextChanges(
  tx: Tx,
  entries: readonly PlacedEntry[],
  actor: AuditContext,
  plan: UnsharingPlan,
): Promise<number> {
  if (entries.length < 2) return 0;
  const { projectId } = entries[0]!;
  const refs = entries.map((entry) => refOf(projectId, entry));
  const current = await captureRecords(tx, refs);
  const earlier = entries.map((entry) => restoreOf(entry)!);
  const other = current.findIndex(
    (now, index) => !now || !differsOnlyInText(earlier[index]!, now),
  );
  const count = other < 0 ? entries.length : other;
  if (count === 0) return 0;

  const reversed = refs.slice(0, count);
  const unshared = reversed.flatMap(
    ({ model, targetId }) => plan.ofRecord.get(`${model}:${targetId}`) ?? [],
  );
  await stopSharing(tx, projectId, new Set(unshared));
  await restoreTexts(tx, earlier.slice(0, count));
  await reindexAll(tx, projectId, reversed);
  const restored = await captureRecords(tx, reversed);
  const undone = await tx.ledgerEntry.createManyAndReturn({
    data: reversed.map((_, index) => {
      const [beforeView, afterView] = updateViews(
        current[index]!,
        restored[index]!,
      );
      const replaced = sectionsReplaced(current[index]!, restored[index]!);
      return {
        ...undoData(entries[index]!, actor),
        beforeData: json(beforeView),
        afterData: json(afterView),
        restoreData: replaced
          ? (replaced as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
        ...undoneRows(current[index]!, beforeView, restored[index]!, replaced),
      };
    }),
    select: { id: true, undoOfEntryId: true },
  });
  const claimed = await tx.$executeRaw`
    UPDATE "ledger_entries" AS entry SET "undoneByEntryId" = undo."id"
    FROM unnest(
      ${undone.map((undo) => undo.undoOfEntryId!)}::text[],
      ${undone.map((undo) => undo.id)}::text[]
    ) AS undo("of", "id")
    WHERE entry."id" = undo."of" AND entry."undoneByEntryId" IS NULL`;
  if (claimed !== count) throw new ConflictException(ALREADY_UNDONE);
  return count;
}

const ALREADY_UNDONE = "This change has already been undone.";

/** What an UNDO entry stores besides the record's views. */
function undoData(entry: EntryRow, actor: AuditContext) {
  return {
    projectId: entry.projectId,
    operation: "UNDO" as const,
    targetModel: entry.targetModel,
    targetId: entry.targetId,
    undoOfEntryId: entry.id,
    reversible: false,
    actorType: actor.type,
    actorId: actor.id,
    actorLabel: actor.label,
    actorUserId: actorUserId(actor),
    importId: actorImportId(actor),
  };
}

/**
 * What an undo's entry stores in replacedRows about the rows it changed.
 * `replaced` is its restore data, the secret sections it replaced, and
 * `others` what it changed besides the record it found.
 */
function undoneRows(
  before: RecordSnapshot | null,
  beforeView: Record<string, unknown> | null,
  after: RecordSnapshot | null,
  replaced: RecordSnapshot | null,
  others: Pick<ReplacedRows, "rows" | "added"> = {},
): StoredRows {
  return rowsOfUndo(
    {
      ...(before && { record: storedBefore(before, beforeView, after) }),
      rows: mergeColumns(
        (after
          ? before && emptyDatesOfRemoved(before.rows, after.rows)
          : before?.linkedRows) ?? {},
        others.rows ?? {},
      ),
      added: mergeColumns(
        after ? addedKeys(before, after) : {},
        others.added ?? {},
      ),
      ...(after && { left: leftDigest(after) }),
    },
    replaced,
  );
}

/** A player's undo that assertPlayerMayUndo refused once it had the lock. */
class PlayerMayNotUndo extends Error {
  constructor(readonly refusal: HttpException) {
    super(refusal.message);
  }
}

/**
 * Reverses one entry: appends its UNDO entry, claims it, and restores, leaving
 * the things in `unshared` shared with nobody (see planUnsharing).
 */
async function reverseEntry(
  tx: Tx,
  ledger: LedgerWriter,
  entry: PlacedEntry,
  actor: AuditContext,
  unshared: ReadonlySet<string>,
) {
  const ref = refOf(entry.projectId, entry);
  const current = await captureRecord(tx, ref, {
    dependents: entry.operation === "CREATE",
  });

  const undoEntry = await tx.ledgerEntry.create({
    data: {
      ...undoData(entry, actor),
      beforeData: json(viewOf(current)),
      afterData: Prisma.JsonNull,
    },
  });

  const claimed = await tx.ledgerEntry.updateMany({
    where: { id: entry.id, undoneByEntryId: null },
    data: { undoneByEntryId: undoEntry.id },
  });
  if (claimed.count !== 1) {
    throw new ConflictException(ALREADY_UNDONE);
  }

  const restore = restoreOf(entry);
  let notices: string[] = [];
  let others: Pick<ReplacedRows, "rows" | "added"> | undefined;
  switch (entry.operation) {
    case "CREATE":
      await deleteCreated(tx, current);
      break;
    case "UPDATE":
      if (isOutlineModel(entry.targetModel)) {
        await restoreOutline(tx, ref, restore!);
      } else {
        if (isLegacyMembershipEdit(entry, restore)) {
          await assertLegacyMembershipsUnchanged(tx, entry, restore!);
        }
        await restoreUpdated(tx, ledger, entry, restore!, unshared);
        await recordUndoneRename(tx, entry, current);
        if (entry.targetModel === "Project") {
          const dates = await restoreCalendarDates(tx, entry, current);
          notices = dates.notices;
          others = { rows: dates.replaced };
        }
      }
      break;
    case "DELETE":
      ({ notices, ...others } = await restoreDeleted(
        tx,
        ledger,
        entry,
        restore!,
        unshared,
      ));
      break;
  }
  if (entry.targetModel === "StoryFact" && entry.operation !== "CREATE") {
    const left = current?.rows.storyFact?.[0];
    await finishRestoredFact(
      tx,
      entry.projectId,
      entry.targetId,
      left ? (left as { nameKey: string; formerNameKeys: string[] }) : null,
    );
  }
  const relationships = restoredRelationships(entry, restore);
  await assertRestoredMembershipsDontOverlap(
    tx,
    entry.projectId,
    relationships.filter((row) => row.kind === "membership"),
  );
  await assertRestoredMeaningsAreNew(
    tx,
    entry.projectId,
    relationships.filter((row) => row.meaning),
  );
  if (entry.targetModel === "EntityFieldSchema") {
    await assertKindsStillDefined(tx, entry.projectId, entry.targetId);
  }
  // An outline restore moves records without changing their text.
  if (restore && !isOutlineModel(entry.targetModel)) {
    await reindexRestored(tx, entry.projectId, restore);
  }

  const restored = await captureRecord(tx, ref, { dependents: false });
  const [beforeView, afterView] = updateViews(current, restored);
  const replaced = sectionsReplaced(current, restored);
  // A legacy membership edit's undo also replaces memberships, which have a
  // history of their own.
  const rows = isLegacyMembershipEdit(entry, restore)
    ? UNKNOWN_ROWS
    : undoneRows(current, beforeView, restored, replaced, others);
  const undone = await tx.ledgerEntry.update({
    where: { id: undoEntry.id },
    data: {
      beforeData: json(beforeView),
      afterData: json(afterView),
      ...(replaced && {
        restoreData: replaced as unknown as Prisma.InputJsonValue,
      }),
      ...rows,
    },
    omit: ENTRY_OMIT,
  });
  return { entry: undone, notices, replaced, rows };
}

/**
 * Places the world's dates in the calendar an undo brought back. Dates that
 * the undone change shortened, and that no one changed since, are as before
 * it. Refuses to leave a period that ends before it starts, or memberships of
 * one character in one organization that overlap. The notices say which dates
 * of the calendar that is gone lost a part, and `replaced` holds the rows as
 * they were.
 */
async function restoreCalendarDates(
  tx: Tx,
  entry: EntryRow,
  current: RecordSnapshot | null,
): Promise<{ notices: string[]; replaced: TableRows }> {
  const { projectId } = entry;
  const was = current?.rows.project?.[0];
  if (!was) return { notices: [], replaced: {} };
  const project = await tx.project.findUniqueOrThrow({
    where: { id: projectId },
    select: calendarSelect,
  });
  const from = statusCalendarOf(was as typeof project);
  const to = statusCalendarOf(project);
  if (!placesDatesAgain(from, to)) return { notices: [], replaced: {} };

  const brokenBefore = await brokenPeriods(tx, projectId, from);
  const stored = entry.restoreData as unknown as StoredRestore | null;
  const { rewritten, replaced } = await placeDatesAgain(
    tx,
    projectId,
    { from, to, moves: new Map() },
    stored?.calendarDates,
  );
  const { endsBeforeStart: turned, overlaps } = newlyBroken(
    brokenBefore,
    await brokenPeriods(tx, projectId, to),
  );
  if (turned.length) {
    const [periods, start, them] =
      turned.length === 1
        ? ["a period", "it starts", "that period"]
        : [`${turned.length} periods`, "they start", "those periods"];
    throw new ConflictException(
      `This change can't be undone: with the earlier calendar, ${periods} would end before ${start}. Change the dates of ${them} first.`,
    );
  }
  if (overlaps.length) {
    throw new ConflictException(
      "This change can't be undone: with the earlier calendar, memberships of the same character and organization would overlap. Change their dates first.",
    );
  }
  if (!rewritten.length) return { notices: [], replaced };
  const items = rewritten
    .slice(0, 5)
    .map(({ before, after }) => `"${before}" is now "${after}"`)
    .join(", ");
  const more = rewritten.length > 5 ? `, and ${rewritten.length - 5} more` : "";
  return {
    notices: [
      `Some dates used days or months that the earlier calendar doesn't have: ${items}${more}.`,
    ],
    replaced,
  };
}

/**
 * An organization edit recorded before memberships were relationships: its
 * restore puts back the organization's migrated memberships as a set (see
 * legacyMembershipSet).
 */
function isLegacyMembershipEdit(
  entry: EntryRow,
  restore: RecordSnapshot | null,
): boolean {
  return (
    entry.operation === "UPDATE" &&
    entry.targetModel === "Entity" &&
    restore?.rows.relationship !== undefined
  );
}

/** An organization, and the memberships that a legacy edit's undo writes. */
interface LegacyMemberships {
  projectId: string;
  targetId: string;
  written: string[];
}

function legacyMembershipsOf(
  { projectId, targetId }: EntryRow,
  restore: RecordSnapshot,
): LegacyMemberships {
  const written = (restore.rows.relationship ?? []).map(({ id }) => String(id));
  return { projectId, targetId, written };
}

/**
 * The memberships a legacy membership edit's undo deletes or puts back: the
 * organization's migrated memberships and the recorded ones, sorted by id.
 */
async function legacyMembershipIds(
  tx: Tx,
  { projectId, targetId, written }: LegacyMemberships,
): Promise<string[]> {
  const current = await tx.relationship.findMany({
    where: {
      projectId,
      ...legacyMembershipSet(targetId),
    },
    select: { id: true },
  });
  return [...new Set([...current.map((r) => r.id), ...written])].sort();
}

/**
 * What assertUndoKeepsSpecies compares with once these entries are undone,
 * or null when none of them can take a species from a character.
 */
async function speciesBeforeUndo(
  tx: Tx,
  projectId: string,
  entries: readonly UndoMember[],
): Promise<SpeciesBeforeUndo | null> {
  const created = entries
    .filter(
      ({ operation, targetModel }) =>
        operation === "CREATE" && targetModel === "Entity",
    )
    .map(({ targetId }) => targetId);
  const deleted: { id: string; name: string }[] = [];
  for (const ids of inBatches(created)) {
    deleted.push(
      ...(await tx.entity.findMany({
        where: { projectId, id: { in: ids }, type: "ITEM" },
        select: { id: true, name: true },
        orderBy: { id: "asc" },
      })),
    );
  }
  const changesFields = entries.some(
    ({ targetModel, targetId }) =>
      targetModel === "EntityFieldSchema" && targetId === "CHARACTER",
  );
  if (!deleted.length && !changesFields) return null;
  return { fields: await characterFields(tx, projectId), deleted };
}

/**
 * The relationships an entry's undo writes back that a rule compares with
 * others of the same pair: memberships, and those with a meaning.
 */
function restoredRelationships(
  entry: EntryRow,
  restore: RecordSnapshot | null,
): Record<string, unknown>[] {
  if (!restore || isOutlineModel(entry.targetModel)) return [];
  const rows =
    entry.operation === "DELETE"
      ? [
          ...(restore.rows.relationship ?? []),
          ...(restore.cascade.relationship ?? []),
        ]
      : entry.operation === "UPDATE"
        ? (restore.rows.relationship ?? [])
        : [];
  return rows.filter((row) => row.kind === "membership" || row.meaning);
}

/**
 * Locks what an undo's relationship checks read, once the undo holds its
 * record locks: the memberships of any legacy membership edit (record locks,
 * as membership writes take them), then the pair of every relationship that
 * restoredRelationships finds (see lockRelationshipPair). Each kind is taken
 * in sorted order, records before pairs, matching relationship writes, so an
 * undo and a relationship write never wait on each other in a cycle within
 * one record.
 */
async function lockRestoredPairs(
  tx: Tx,
  projectId: string,
  { legacyMemberships, pairs }: TouchedByUndo,
): Promise<void> {
  const records = new Set<string>();
  for (const legacy of legacyMemberships) {
    for (const id of await legacyMembershipIds(tx, legacy)) records.add(id);
  }
  await lockRecords(
    tx,
    [...records]
      .sort()
      .map((targetId) => ({ projectId, model: "Relationship", targetId })),
  );
  await lockRelationshipPairs(
    tx,
    projectId,
    [...pairs.keys()].sort().map((key) => pairs.get(key)!),
  );
}

/**
 * Refuses an undo that leaves a membership it wrote back overlapping another
 * membership of the same character and organization, the rule every
 * membership write keeps. Checked after the restore, so a period whose event
 * was deleted since is compared as restored. The caller holds the pairs'
 * locks (see lockRestoredPairs).
 */
async function assertRestoredMembershipsDontOverlap(
  tx: Tx,
  projectId: string,
  memberships: Record<string, unknown>[],
): Promise<void> {
  if (!memberships.length) return;
  const calendar = await loadStatusCalendar(tx, projectId);
  const all = memberships.map((row) => String(row.id)).sort();
  for (const ids of inBatches(all)) {
    await assertMembershipsDontOverlap(tx, projectId, ids, calendar);
  }
}

async function assertMembershipsDontOverlap(
  tx: Tx,
  projectId: string,
  ids: string[],
  calendar: Awaited<ReturnType<typeof loadStatusCalendar>>,
): Promise<void> {
  const restored = await tx.relationship.findMany({
    where: { id: { in: ids }, kind: "membership" },
    include: relationshipInclude,
    orderBy: { id: "asc" },
  });
  const pairOf = (row: { sourceEntityId: string; targetEntityId: string }) =>
    `${row.sourceEntityId}:${row.targetEntityId}`;
  const ofPair = new Map<string, typeof restored>();
  for (const membership of await tx.relationship.findMany({
    where: {
      projectId,
      kind: "membership",
      sourceEntityId: { in: restored.map((row) => row.sourceEntityId) },
      targetEntityId: { in: restored.map((row) => row.targetEntityId) },
    },
    include: relationshipInclude,
  })) {
    const pair = pairOf(membership);
    ofPair.set(pair, [...(ofPair.get(pair) ?? []), membership]);
  }
  for (const membership of restored) {
    const overlapping = firstOverlapping(
      ofPair.get(pairOf(membership)) ?? [],
      relationshipPeriod(membership, calendar),
      membership.id,
      calendar,
    );
    if (overlapping) {
      throw new ConflictException(
        `This change can't be undone: it would give ${membership.sourceEntity.name} a membership in ${membership.targetEntity.name} that overlaps another one (relationship ${overlapping.id}). End or delete that membership first.`,
      );
    }
  }
}

/**
 * Refuses an undo that brings back a relationship whose meaning another one
 * of the same pair has by now, the rule every relationship write keeps. The
 * caller holds the pairs' locks (see lockRestoredPairs).
 */
async function assertRestoredMeaningsAreNew(
  tx: Tx,
  projectId: string,
  relationships: Record<string, unknown>[],
): Promise<void> {
  const all = relationships.map((row) => String(row.id)).sort();
  for (const ids of inBatches(all)) {
    const [taken] = await tx.$queryRaw<
      { meaning: RelationshipMeaning; source: string; target: string }[]
    >`
      SELECT back."meaning"::text AS "meaning", source."name" AS "source",
        target."name" AS "target"
      FROM "relationships" back
      JOIN "relationships" other
        ON other."sourceEntityId" = back."sourceEntityId"
        AND other."targetEntityId" = back."targetEntityId"
        AND other."meaning" = back."meaning"
        AND other."id" <> back."id"
      JOIN "entities" source ON source."id" = back."sourceEntityId"
      JOIN "entities" target ON target."id" = back."targetEntityId"
      WHERE back."id" = ANY(${ids}::text[])
        AND back."projectId" = ${projectId}
      ORDER BY back."id" LIMIT 1`;
    if (taken) {
      throw new ConflictException(
        `This change can't be undone: the world already has a relationship that says ${meaningText(taken.meaning, taken.source, taken.target)}.`,
      );
    }
  }
}

/**
 * Refuses a legacy membership edit's undo (see isLegacyMembershipEdit) when
 * any membership it would delete or put back was changed after the entry,
 * so it never overwrites that change. The organization's own later entries
 * don't cover these: since the upgrade, each membership has its own history.
 * The caller holds the memberships' locks (see lockRestoredPairs).
 */
async function assertLegacyMembershipsUnchanged(
  tx: Tx,
  entry: EntryRow & { sequence: bigint },
  restore: RecordSnapshot,
): Promise<void> {
  const later = await tx.ledgerEntry.findFirst({
    where: {
      projectId: entry.projectId,
      targetModel: "Relationship",
      targetId: {
        in: await legacyMembershipIds(tx, legacyMembershipsOf(entry, restore)),
      },
      operation: { not: "UNDO" },
      undoneByEntryId: null,
      AND: [newerThan(entry)],
    },
    select: { id: true },
  });
  if (later) {
    throw new ConflictException(
      "This change can't be undone: a membership it changed was edited after it. Undo that change first.",
    );
  }
}

/**
 * Undoing an entity's rename gives it its earlier slug back. The slug it
 * leaves is recorded as a former slug, as a rename records it, so links made
 * to that address in the meantime keep working, unless it is already another
 * entity's former slug: the rename took it over from that entity, and the
 * undo gives it back.
 */
async function recordUndoneRename(
  tx: Tx,
  entry: EntryRow,
  current: RecordSnapshot | null,
) {
  if (entry.targetModel !== "Entity") return;
  const left = current?.rows.entity?.[0];
  const from = left?.slug;
  if (typeof from !== "string" || typeof left?.name !== "string") return;
  const restored = await tx.entity.findUnique({
    where: { id: entry.targetId },
    select: { slug: true },
  });
  if (!restored) return;
  await recordFormerSlug(tx, {
    projectId: entry.projectId,
    entityId: entry.targetId,
    from,
    to: restored.slug,
    name: left.name,
    keepOtherEntity: true,
  });
}

/** Tables whose rows are, or belong to, records with referencing text. */
const SOURCE_TABLES: Partial<Record<Table, [SourceModel, string]>> = {
  entity: ["Entity", "id"],
  character: ["Entity", "entityId"],
  loreArticle: ["LoreArticle", "id"],
  timelineEvent: ["TimelineEvent", "id"],
  plotline: ["Plotline", "id"],
  plotPoint: ["PlotPoint", "id"],
  work: ["Work", "id"],
  chapter: ["Chapter", "id"],
  scene: ["Scene", "id"],
  quest: ["Quest", "id"],
  conversation: ["Conversation", "id"],
};

/** Rebuilds the reference index for every source record an undo put back. */
async function reindexRestored(
  tx: Tx,
  projectId: string,
  restore: RecordSnapshot,
): Promise<void> {
  const sources = new Map<SourceModel, Set<string>>();
  for (const rows of [restore.rows, restore.cascade]) {
    for (const [table, list] of Object.entries(rows)) {
      const source = SOURCE_TABLES[table as Table];
      if (!source || !list) continue;
      const [model, key] = source;
      const ids = sources.get(model) ?? new Set();
      sources.set(model, ids);
      for (const row of list) {
        const id = row[key];
        if (typeof id === "string") ids.add(id);
      }
    }
  }
  for (const [model, ids] of sources) {
    if (ids.size) await reindexSources(tx, projectId, model, [...ids]);
  }
}

/**
 * Naming rules for a name or title that is changing. Unchanged names are
 * never checked, so records saved before a rule existed stay editable.
 */
function assertNameRules(model: RenameableModel, name: string): void {
  if (!isReferenceSafeName(name)) {
    throw new BadRequestException(
      referenceSafeNameMessage(model === "LoreArticle" ? "title" : "name"),
    );
  }
  if (model === "ItemType" && !isPrefixSafeTypeName(name)) {
    throw new BadRequestException(PREFIX_SAFE_TYPE_NAME_MESSAGE);
  }
}

/**
 * Refuses an undo that would take away a kind entities still have: their
 * kind would name nothing. The author changes those entities first.
 */
async function assertKindsStillDefined(
  tx: Tx,
  projectId: string,
  entityType: string,
): Promise<void> {
  if (!["CHARACTER", "LOCATION", "ORGANIZATION"].includes(entityType)) return;
  const type = entityType as "CHARACTER" | "LOCATION" | "ORGANIZATION";
  const schema = await tx.entityFieldSchema.findUnique({
    where: { projectId_entityType: { projectId, entityType: type } },
    select: { kinds: true },
  });
  const kinds = schema?.kinds ?? [];
  const stranded = await tx.entity.findMany({
    where: {
      projectId,
      type,
      kind: { not: null, notIn: kinds },
    },
    orderBy: { name: "asc" },
    select: { name: true, kind: true },
    take: 6,
  });
  if (stranded.length === 0) return;
  const named = stranded
    .slice(0, 5)
    .map((e) => `${e.name} (${e.kind})`)
    .join(", ");
  throw new ConflictException(
    `This change can't be undone: it would remove kinds that entities still have: ${named}${stranded.length > 5 ? ", and more" : ""}. Change their kind first.`,
  );
}

/**
 * World fields any Author/GM may change, and so may undo: the calendar, the
 * players' present, and the story cutoff (see the project routes' access levels). Every other
 * Project field, such as the name and address, visibility, description, or
 * credit, needs admin rights to change and therefore to undo.
 */
const AUTHOR_PROJECT_FIELD = /^(timeline|publicUntil|mapRange|playersNow)/;
const BOOKKEEPING_PROJECT_FIELDS = new Set([
  "updatedAt",
  "hiddenRecordCount",
  DATE_LABELS,
]);

/**
 * Refuses an undo, by someone without admin rights, that would put back a
 * world setting only admins may change. Undo restores whatever an entry
 * recorded, so it checks the fields the entry changed, not the route the
 * change came through.
 */
function assertNoAdminSettings(entries: LedgerEntry[]): void {
  for (const entry of entries) {
    if (entry.targetModel !== "Project") continue;
    const before = asRecord(entry.beforeData);
    const after = asRecord(entry.afterData);
    const changed =
      before && after
        ? [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
            (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
          )
        : null;
    const adminOnly =
      changed === null ||
      changed.some(
        (key) =>
          !AUTHOR_PROJECT_FIELD.test(key) &&
          !BOOKKEEPING_PROJECT_FIELDS.has(key),
      );
    if (adminOnly) {
      throw new ForbiddenException(
        "Undoing this change to the world's settings needs admin rights.",
      );
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * History entries as a reader may see them. A player sees only entries they
 * made (see findByProject), and from those only what they may change on
 * their own characters: the snapshot of such a character keeps the keys a
 * player edits (PLAYER_SNAPSHOT_KEYS, without other names, whose snapshot
 * lists secret ones by name), redacted, and every other entry, such as a
 * link their rename rewrote in another record, keeps no snapshot. Changes
 * and summaries are then described from what is left, so they can't name a
 * field, value, or record the reader may not see. Authors (no visibility)
 * get the entries unchanged.
 */
async function asSeenBy<
  E extends {
    targetModel: string;
    targetId: string;
    beforeData: unknown;
    afterData: unknown;
  },
>(entries: E[], visibility: Visibility | undefined): Promise<E[]> {
  if (!visibility?.restricted) return entries;
  const isOwn = (entry: E) =>
    entry.targetModel === "Entity" &&
    visibility.ownCharacters.has(entry.targetId);
  const redact = await visibility.redactor(
    entries
      .filter(isOwn)
      .flatMap(({ beforeData, afterData }) => [beforeData, afterData]),
  );
  const shown = (data: unknown) => {
    if (data === null || typeof data !== "object") return null;
    let seen: unknown;
    try {
      seen = redact(data);
    } catch {
      return null;
    }
    return Object.fromEntries(
      Object.entries(seen as Record<string, unknown>).filter(
        ([key]) => key !== "names" && PLAYER_SNAPSHOT_KEYS.has(key),
      ),
    );
  };
  return entries.map((entry) => {
    const own = isOwn(entry);
    return {
      ...entry,
      beforeData: own ? shown(entry.beforeData) : null,
      afterData: own ? shown(entry.afterData) : null,
    };
  });
}

/** Names the transaction `tx` runs in, as its history entries do. */
async function currentTransaction(
  tx: Tx,
): Promise<{ xactId: bigint; xactStartedAt: Date }> {
  const [row] = await tx.$queryRaw<{ xactId: bigint; xactStartedAt: Date }[]>`
    SELECT pg_current_xact_id()::text::bigint AS "xactId",
      transaction_timestamp()::timestamptz(3) AS "xactStartedAt"`;
  return row!;
}

/** What is left to do for a world once a restore of it is saved. */
export interface RestoreFollowUp {
  madePrivate: boolean;
  /** Pictures the public can't open any more. */
  pictures: string[];
  hidingChanged: boolean;
}

/** How long the list of the history reuses how far back a world goes. */
const REACH_KEPT_MS = 60_000;

/**
 * What picturesItHides found: the pictures to purge, and the worlds whose
 * hidden records may have changed (changesWhatIsHidden).
 */
interface HidingFound {
  pictures: string[];
  changed: Set<string>;
}

/**
 * The history entries a transaction has written so far, all in `projectIds`,
 * oldest first: what reads them may stop at the first change it looks for.
 */
async function entriesWrittenIn(tx: Tx, projectIds: ReadonlySet<string>) {
  if (!projectIds.size) return [];
  return tx.ledgerEntry.findMany({
    // By project first, so the (projectId, xactId) index serves it.
    where: {
      projectId: { in: [...projectIds] },
      ...(await currentTransaction(tx)),
    },
    select: {
      projectId: true,
      targetModel: true,
      targetId: true,
      operation: true,
    },
    orderBy: { sequence: "asc" },
  });
}

/** The ids of records hidden in `after` that `before` showed. */
function becameHidden(before: StoryCutoff, after: StoryCutoff): string[] {
  const kinds = [
    "entities",
    "lore",
    "events",
    "eras",
    "scenes",
    "plotPoints",
  ] as const;
  return kinds.flatMap((kind) =>
    [...after[kind]].filter((id) => !before[kind].has(id)),
  );
}
