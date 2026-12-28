import { calendarSelect, statusCalendarOf } from "../timeline/era-calendar";
import {
  brokenPeriods,
  newlyBroken,
  placeDatesAgain,
  type RewrittenDate,
} from "../timeline/calendar-dates";
import { placesDatesAgain } from "../timeline/calendar-change";
import { lockCalendar } from "../timeline/calendar-lock";
import { DATE_LABELS } from "./written-dates";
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
import { shouldRerunTransaction } from "../common/database-conflicts";
import { EntitlementsService } from "../billing/entitlements.service";
import { WikiRevalidationService } from "../wiki-revalidation/wiki-revalidation.service";
import { actorUserId, AuditContext } from "./audit.types";
import type {
  FieldDefinition,
  HistoryPerson,
  HistoryText,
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
  findOverlappingMembership,
  lockMembershipPair,
} from "../relationships/relationship-writes";
import {
  DescribableEntry,
  DescribeContext,
  describeEntry,
  formatSources,
  EntryDescription,
  entityRefValues,
} from "./describe-entry";
import { referenceKey } from "@loreum/references";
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
  RenameableModel,
  SourceModel,
} from "../references/reference-index";
import {
  applyRewrite,
  nameOf,
  planRenameRewrites,
  Rename,
} from "../references/reference-rewrite";
import {
  captureRecord,
  changedRowsOnly,
  compactForStorage,
  deleteCreated,
  emptyRestore,
  existingRecords,
  expandStored,
  isOutlineModel,
  grantsOfDeleted,
  isReversible,
  LedgerModel,
  legacyMembershipSet,
  lockRecord,
  lockRenames,
  mergeRows,
  RecordSnapshot,
  recordsOfGrants,
  restoreDeleted,
  restoreOutline,
  restoreUpdated,
  sameView,
  sectionsReplaced,
  stateBefore,
  stopSharing,
  StoredRestore,
  Table,
  tryLockRenames,
  Tx,
  withUnshared,
  updateViews,
  viewOf,
} from "./record-snapshot";
import { RecordChanges } from "./record-changes";
import { canHaveSittings, isOpenSitting } from "./sittings";
import { textsOfVersion } from "./version-texts";
import {
  NOTHING_UNSHARED,
  planUnsharing,
  relationshipEnds,
} from "./undo-unsharing";
import { LINK } from "./view-text";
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
   * undoing it puts back, and how many of them its author was told of.
   */
  calendarDates?: { forUndo: readonly RewrittenDate[]; shortened: number };
  /**
   * What the restore of an older version left shared with nobody, by grantKey.
   * Kept so that undoing an older entry doesn't share it again.
   */
  unshared?: ReadonlySet<string>;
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
   * Appends the entry. Resolves to the id of the group the entry belongs to
   * (its own id when it opens one or is a rename), or undefined when it
   * belongs to none or nothing was recorded.
   */
  record(input: LedgerRecordInput): Promise<string | undefined>;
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
  limit?: number;
  offset?: number;
}

// Snapshots of large records (a work with many scenes) take several queries.
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 30_000 };
// A batch runs up to 100 writes in one transaction.
const BATCH_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 120_000 };
// No transaction that writes ledger entries runs longer than this.
const LONGEST_TRANSACTION_MS = Math.max(
  TRANSACTION_OPTIONS.timeout,
  BATCH_TRANSACTION_OPTIONS.timeout,
);

/** How long a batch waits for a world another batch or rename holds. */
export const BATCH_LOCK_WAIT_MS = 10_000;
// The longest pause between a waiting batch's attempts at the lock.
const BATCH_LOCK_RETRY_MAX_MS = 1_000;

/** Thrown inside a batch's transaction when the rename lock is taken. */
class RenameLockBusy extends Error {}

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

  /** How long a batch waits for a busy world; tests shorten it. */
  batchLockWaitMs = BATCH_LOCK_WAIT_MS;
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
   */
  async transact<T>(
    audit: AuditContext | undefined,
    work: (tx: Tx, ledger: LedgerWriter) => Promise<T>,
  ): Promise<T> {
    const batch = this.batches.getStore();
    if (batch) return work(batch.tx, batch.ledger);

    return this.retryConflicts(async () => {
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
        written = await entriesWrittenIn(tx, await currentTransactionId(tx));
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
    });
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
   * in one project run one at a time. While another holds it, the batch rolls
   * back and tries again after a pause, holding no database connection
   * meanwhile, for up to batchLockWaitMs; then it is refused with an error
   * asking the client to try again. Nothing has run by then, so starting
   * over is safe. Other batches take no lock.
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
    options: { lockRenames: boolean },
  ): Promise<{ result: T; historyEntryId: string | null }> {
    if (this.batches.getStore()) {
      throw new Error("A batch can't run inside another batch.");
    }
    return this.retryConflicts(() =>
      this.batchAttempt(projectId, audit, work, options.lockRenames),
    );
  }

  /** One run of a batch; see batch. */
  private async batchAttempt<T>(
    projectId: string,
    audit: AuditContext,
    work: () => Promise<T>,
    lockRenames: boolean,
  ): Promise<{ result: T; historyEntryId: string | null }> {
    const deadline = Date.now() + this.batchLockWaitMs;
    for (let attempt = 0; ; attempt++) {
      const touchedProjects = new Set<string>();
      const changedProjects = new Set<string>();
      let madePrivate: string[] = [];
      let written: WrittenEntry[] = [];
      let hiding: HidingFound = { pictures: [], changed: new Set() };
      let reveals: WorldRecordRevealed[] = [];
      const operation: BatchOperation = {
        id: undefined,
        renameLocked: lockRenames,
        entries: 0,
      };
      try {
        const result = await this.prisma.runInSharedTransaction(async (tx) => {
          if (lockRenames && !(await tryLockRenames(tx, projectId))) {
            throw new RenameLockBusy();
          }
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
          written = await entriesWrittenIn(tx, await currentTransactionId(tx));
          hiding = await this.picturesItHides(tx, written);
          reveals = await this.recordsItReveals(tx, written, hiding, audit);
          return done;
        }, BATCH_TRANSACTION_OPTIONS);
        await this.afterCommit(
          touchedProjects,
          madePrivate,
          written,
          hiding,
          reveals,
        );
        return { result, historyEntryId: operation.id ?? null };
      } catch (err) {
        if (!(err instanceof RenameLockBusy)) throw err;
        const left = deadline - Date.now();
        if (left <= 0) {
          throw new ConflictException(
            "another change to this world is in progress, so these changes couldn't start; try again in a moment",
          );
        }
        // Exponential with jitter, so batches queued together spread out.
        const pause = Math.min(BATCH_LOCK_RETRY_MAX_MS, 50 * 2 ** attempt);
        await sleep(Math.min(left, pause * (0.5 + Math.random() / 2)));
      }
    }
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
    const assertWritable = async (projectId: string) => {
      if (writableProjects.has(projectId)) return;
      await lockCalendar(tx, projectId, "shared");
      await this.entitlements.assertProjectWritable(tx, projectId);
      writableProjects.add(projectId);
    };

    const ledger: LedgerWriter = {
      enabled: audit !== undefined,
      projectChanged: (projectId) => {
        changedProjects.add(projectId);
      },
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
      record: async (input) => {
        await assertWritable(input.projectId);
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
        if (input.operation !== "DELETE" && isSourceModel(input.model)) {
          await reindexSource(tx, input.projectId, input.model, input.targetId);
        }
        if (rename) {
          await this.rewriteReferences(tx, ledger, rename, operationId);
        }
        return operationId;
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
    const before = input.before ?? null;
    const [beforeView, afterView] = updateViews(before, after);
    if (afterView && input.calendarDates?.shortened) {
      afterView.timelineDatesShortened = input.calendarDates.shortened;
    }
    const now = new Date();
    const writers = input.sitting
      ? withoutRepeats([
          actorUserId(actor),
          ...input.sitting.contributorUserIds,
        ])
      : [];
    if (input.sitting && before && after) {
      const extended = await extendSitting(tx, input, {
        before,
        after,
        beforeView,
        afterView,
        writers,
        now,
      });
      if (extended) return extended;
    }
    const reversible =
      isReversible(input.model, input.operation) &&
      (input.operation === "CREATE" || before !== null);

    const created = await tx.ledgerEntry.create({
      data: {
        projectId: input.projectId,
        operationId: input.operationId ?? null,
        operation: input.operation,
        targetModel: input.model,
        targetId: input.targetId,
        beforeData: json(beforeView),
        afterData: json(afterView),
        restoreData: restoreDataFor(
          input.operation,
          before,
          beforeView,
          after,
          input.calendarDates?.forUndo,
          input.unshared,
        ),
        reversible,
        actorType: actor.type,
        actorId: actor.id,
        actorLabel: actor.label,
        actorUserId: actorUserId(actor),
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
      where: { projectId, createdAt: { gte: windowStart } },
    });
    const keep = Math.min(
      maxHistoryEntries,
      Math.max(minHistoryEntries, inWindow),
    );
    const oldestKept = await this.prisma.ledgerEntry.findFirst({
      where: { projectId },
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
            oldestKept.createdAt.getTime() + LONGEST_TRANSACTION_MS,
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

  async findByProject(projectId: string, options?: FindOptions) {
    const retained = await this.retainedFilter(projectId);
    const where: Prisma.LedgerEntryWhereInput = {
      projectId,
      ...(retained && { AND: [retained] }),
    };
    if (options?.targetModel) where.targetModel = options.targetModel;
    if (options?.targetId) where.targetId = options.targetId;
    if (options?.player) {
      where.AND = [
        ...(retained ? [retained] : []),
        await this.playerEntries(projectId, options.player),
      ];
    }

    const [entries, total] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where,
        omit: ENTRY_OMIT,
        orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
        take: options?.limit ?? 50,
        skip: options?.offset ?? 0,
      }),
      this.prisma.ledgerEntry.count({ where }),
    ]);

    return {
      entries: await this.describe(
        projectId,
        await asSeenBy(entries, options?.player?.visibility),
        options?.player,
      ),
      total,
    };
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
      omit: ENTRY_OMIT,
    });
    if (!entry) throw new NotFoundException("Ledger entry not found");
    const [described] = await this.describe(
      projectId,
      await asSeenBy([entry], player?.visibility),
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
  ): Promise<Array<T & EntryDescription & EntryPeople & EntryTexts>> {
    if (entries.length === 0) return [];
    const personIds = withoutRepeats(entries.flatMap(writersOf));
    const [builtIn, itemTypes, project, persons, texts] = await Promise.all([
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
      personIds.length === 0
        ? Promise.resolve([])
        : this.prisma.user.findMany({
            where: { id: { in: personIds } },
            select: { id: true, name: true, username: true },
          }),
      // Players can't restore a text.
      player ? null : this.restorableTexts(projectId, entries),
    ]);
    const people = new Map(
      persons.map((p): [string, HistoryPerson] => [
        p.id,
        { id: p.id, name: p.name?.trim() || p.username },
      ]),
    );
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
    const context: DescribeContext = {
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
    return entries.map((entry) => ({
      ...entry,
      ...describeEntry(entry, context),
      person: (entry.actorUserId && people.get(entry.actorUserId)) || null,
      contributors: writersOf(entry).flatMap((id) => people.get(id) ?? []),
      restorableTexts: texts?.get(entry.id) ?? [],
    }));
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
    // Only an operation's first entry, which undoes all of it: undoing one
    // link rewrite alone would leave the rename half undone.
    if (entry.operationId !== null && entry.operationId !== entryId) {
      throw new ForbiddenException(
        "Players can undo only their own changes to their characters",
      );
    }
    const group = await db.ledgerEntry.findMany({
      where: {
        projectId,
        OR: [{ id: entryId }, { operationId: entry.operationId ?? entryId }],
      },
      select: {
        actorUserId: true,
        targetModel: true,
        targetId: true,
        operation: true,
        beforeData: true,
        afterData: true,
      },
    });
    const ownEdit = (row: (typeof group)[number]) =>
      row.operation === "UPDATE" &&
      row.targetModel === "Entity" &&
      player.ownCharacterIds.has(row.targetId) &&
      isPlayerEditableChange(row.beforeData, row.afterData);
    const edits = group.filter(ownEdit);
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
    const prefixes = await loadPrefixes(db, projectId);
    const isRewrite = (row: (typeof group)[number]) =>
      rename !== undefined &&
      row.operation === "UPDATE" &&
      isLinkRewrite(row, rename, prefixes);
    const allowed =
      edits.length > 0 &&
      group.every(
        (row) =>
          row.actorUserId === player.userId && (ownEdit(row) || isRewrite(row)),
      );
    if (!allowed) {
      throw new ForbiddenException(
        "Players can undo only their own changes to their characters",
      );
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
  async previewUndo(projectId: string, entryId: string): Promise<UndoPreview> {
    await this.findById(projectId, entryId);
    return this.prisma.$transaction(async (tx) => {
      const entry = await tx.ledgerEntry.findFirst({
        where: { id: entryId, projectId },
        omit: { sequence: false },
      });
      if (!entry) throw new NotFoundException("Ledger entry not found");
      assertUndoable(entry);
      const entries = withRestoreData([
        ...(await undoneWith(tx, entry)),
        entry,
      ]);
      const plan = await planUnsharing(tx, entries);
      const notices = plan.notices("will");
      for (const deleted of entries) {
        if (deleted.operation !== "DELETE" || !deleted.restore) continue;
        const { rows, cascade } = deleted.restore;
        const grants = await grantsOfDeleted(
          tx,
          deleted,
          mergeRows(rows, cascade),
          plan.unshared,
        );
        notices.push(...grants.notices);
      }
      return { notices: [...new Set(notices)] };
    });
  }

  private async undoEntry(
    viewer: WorldViewer,
    entryId: string,
    actor: AuditContext,
    player: UndoingPlayer | undefined,
  ) {
    const projectId = viewer.project.id;
    const retained = await this.retainedFilter(projectId);
    return this.transact(actor, async (tx, ledger) => {
      // An undo writes its entries directly, not through the ledger writer.
      await this.entitlements.assertProjectWritable(tx, projectId);
      const found = await tx.ledgerEntry.findFirst({
        where: {
          id: entryId,
          projectId,
          ...(retained && { AND: [retained] }),
        },
        select: {
          targetModel: true,
          targetId: true,
          operation: true,
          operationId: true,
          beforeData: true,
          restoreData: true,
        },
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
      // Undoing a rename changes names and rewrites text like a rename does,
      // so it queues behind other renames the same way.
      if (found.operationId === entryId) await lockRenames(tx, projectId);

      // Waits for any write or undo in flight on the records this undo
      // changes, so the checks below see their committed results. An
      // operation's entries were all written in one transaction and never
      // change (an entry that automatic saves extend is in no operation), so
      // they can be read before locking; locking them all up
      // front, in the order writes use, keeps the undo from deadlocking
      // with a write that holds one of them.
      const members =
        found.operationId === entryId
          ? await tx.ledgerEntry.findMany({
              where: { projectId, operationId: entryId, id: { not: entryId } },
              select: {
                targetModel: true,
                targetId: true,
                operation: true,
                beforeData: true,
                restoreData: true,
              },
            })
          : [];
      const locked: { targetModel: string; targetId: string }[] = [];
      for (const member of [found, ...members]) {
        locked.push(member, ...conversationsOfCards(member));
        for (const targetId of relationshipEnds(restoreOf(member))) {
          locked.push({ targetModel: "Entity", targetId });
        }
        if (member.operation === "DELETE") {
          const shared = await recordsOfGrants(
            tx,
            projectId,
            member.restoreData,
          );
          locked.push(
            ...shared.map(({ model, targetId }) => ({
              targetModel: model,
              targetId,
            })),
          );
        }
      }
      for (const ref of locked.sort(compareLockOrder)) {
        await lockRecord(tx, refOf(projectId, ref));
      }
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
      const entry = await tx.ledgerEntry.findFirstOrThrow({
        where: { id: entryId, projectId },
        omit: { sequence: false },
      });
      assertUndoable(entry);

      const group = await undoneWith(tx, entry);

      // A lone member of an operation counts the operation's later entries
      // too: a batch can change the same record twice.
      await assertNoLaterChange(
        tx,
        entry,
        entry.operationId === entry.id ? entry.id : null,
        null,
      );
      const kind = operationKind(entry, group);
      for (const member of group) {
        assertUndoable(member);
        await assertNoLaterChange(tx, member, entry.id, {
          kind,
          name: describe(member),
        });
      }

      if (!viewer.isAdmin) assertNoAdminSettings([entry, ...group]);
      await lockRestoredMemberships(tx, projectId, [...group, entry]);
      if ([entry, ...group].some((e) => e.targetModel === "Project")) {
        ledger.projectChanged(projectId);
      }
      const plan =
        viewer.role === "PLAYER"
          ? NOTHING_UNSHARED
          : await planUnsharing(tx, withRestoreData([...group, entry]));
      const notices = plan.notices("did");
      for (const member of group) {
        const undone = await reverseEntry(tx, member, actor, plan.unshared);
        notices.push(...undone.notices);
      }
      const undone = await reverseEntry(tx, entry, actor, plan.unshared);
      notices.push(...undone.notices);
      if (plan.unshared.size) {
        // Those of the undone records are gone already; these are of the
        // records at the ends of a relationship.
        await stopSharing(tx, projectId, plan.unshared);
        await tx.ledgerEntry.update({
          where: { id: undone.entry.id },
          data: {
            restoreData: json(
              withUnshared(
                undone.replaced ?? emptyRestore(refOf(projectId, entry)),
                plan.unshared,
              ),
            ),
          },
          select: { id: true },
        });
      }
      return { ...undone.entry, notices: [...new Set(notices)] };
    });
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
    const before = new Map<string, RecordSnapshot | null>();
    const lock = async (source: { model: SourceModel; id: string }) => {
      const key = `${source.model}:${source.id}`;
      if (before.has(key)) return;
      before.set(
        key,
        await ledger.capture(
          rename.projectId,
          source.model,
          source.id,
          "update",
        ),
      );
    };

    // Locked and updated in the order every multi-record write uses (see
    // compareLockOrder), so writes touching the same records rarely
    // deadlock, and are run again when they do. The records the reference
    // index names are locked first; reading the locked text can then find
    // more, which are locked in a second pass in the same order. Locking
    // them all in one pass would mean planning from text not yet locked.
    const byId = <R extends { model: string; id: string }>(rows: R[]) =>
      [...rows].sort((a, b) =>
        compareLockOrder(
          { targetModel: a.model, targetId: a.id },
          { targetModel: b.model, targetId: b.id },
        ),
      );
    for (const source of byId(await this.planReferenceRewrites(tx, rename))) {
      await lock(source);
    }
    const plans = byId(await planRenameRewrites(tx, rename));
    for (const plan of plans) await lock(plan);

    for (const plan of plans) {
      if (!(await applyRewrite(tx, plan))) continue;
      await ledger.record({
        projectId: rename.projectId,
        operation: "UPDATE",
        model: plan.model,
        targetId: plan.id,
        before: before.get(`${plan.model}:${plan.id}`) ?? null,
        operationId,
      });
    }
  }

  /** Follow-up work for the projects a committed transaction changed. */
  private async afterCommit(
    touchedProjects: Set<string>,
    madePrivate: string[],
    written: readonly WrittenEntry[],
    hiding: HidingFound,
    reveals: readonly WorldRecordRevealed[],
    autosavedProjects: ReadonlySet<string> = new Set(),
  ) {
    this.announcePrivate(madePrivate);
    // What readers may see can change with any write, an undo included.
    const changed = new Set([
      ...touchedProjects,
      ...written.map((entry) => entry.projectId),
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
    this.recordChanges.announce(written, autosavedProjects);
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
   * mentions.
   */
  private async picturesUsedBy(
    projectId: string,
    recordIds: string[],
  ): Promise<string[]> {
    if (recordIds.length === 0) return [];
    const rows = await this.committed.$queryRaw<{ id: string }[]>`
      WITH used_text AS (
        SELECT concat_ws(' ', summary, description, backstory, notes,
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
          await tx.project.update({
            where: { id: projectId },
            data: { hiddenRecordCount: hidden },
          });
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
    const { count: pruned } = await this.prisma.ledgerEntry.deleteMany({
      where: { projectId, NOT: retained },
    });
    if (pruned > 0) {
      this.logger.log(
        `Pruned ${pruned} ledger entries for project ${projectId}`,
      );
    }
    return pruned;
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
  const { pronouns: _hidden, ...rest } = snapshot as Record<string, unknown>;
  return rest;
}

/**
 * What an undo needs: nothing for a CREATE (it deletes the current record),
 * the record's own rows for an UPDATE, and everything the delete removed for a
 * DELETE.
 */
function restoreDataFor(
  operation: LedgerChange,
  before: RecordSnapshot | null,
  beforeView: Record<string, unknown> | null,
  after: RecordSnapshot | null,
  calendarDates: readonly RewrittenDate[] = [],
  unshared?: ReadonlySet<string>,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (operation === "CREATE" || !before) return Prisma.DbNull;
  if (isOutlineModel(before.model)) {
    // An outline undo checks the order is still the one this change made.
    return {
      ...before,
      expectedRows: after?.rows ?? {},
    } as unknown as Prisma.InputJsonValue;
  }
  const restore =
    operation === "UPDATE" ? changedRowsOnly(before, after) : before;
  const stored: StoredRestore = {
    ...compactForStorage(
      restore,
      beforeView,
      operation === "UPDATE" ? after : null,
    ),
    ...(calendarDates.length && { calendarDates: [...calendarDates] }),
  };
  return (unshared?.size
    ? withUnshared(stored, unshared)
    : stored) as unknown as Prisma.InputJsonValue;
}

function json(
  value: object | null,
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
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

type EntryRow = Awaited<ReturnType<Tx["ledgerEntry"]["findFirstOrThrow"]>>;

/** A player who undoes a change, and the characters they play. */
export interface UndoingPlayer {
  userId: string;
  ownCharacterIds: ReadonlySet<string>;
}

/** What the history never shows of an entry. */
const ENTRY_OMIT = { restoreData: true, sittingOpenedAt: true } as const;

/** What describe reads of an entry besides what describeEntry does. */
interface ListedEntry {
  id: string;
  targetModel: string;
  targetId: string;
  actorUserId: string | null;
  contributorUserIds: string[];
}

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
  });
  if (
    !newest ||
    !isOpenSitting(newest, save.now) ||
    !sameView(newest.afterData, save.beforeView)
  ) {
    return null;
  }
  const original = stateBefore(restoreOf(newest)!, save.before);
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
      xactId: await currentTransactionId(tx),
    },
  });
  // Zero when retention deleted the entry just now.
  return count === 1 ? newest.id : null;
}

type PlacedEntry = EntryRow & { sequence: bigint };

/**
 * The other entries that undoing this one also undoes: those of the operation
 * it opens. Newest first: a batch may create a record and then change it, or
 * create a chapter in a work it created.
 */
async function undoneWith(tx: Tx, entry: EntryRow): Promise<PlacedEntry[]> {
  if (entry.operationId !== entry.id) return [];
  return tx.ledgerEntry.findMany({
    where: {
      projectId: entry.projectId,
      operationId: entry.id,
      id: { not: entry.id },
      operation: { not: "UNDO" },
      undoneByEntryId: null,
    },
    omit: { sequence: false },
    orderBy: { sequence: "desc" },
  });
}

function withRestoreData(entries: PlacedEntry[]) {
  return entries.map((entry) => ({ ...entry, restore: restoreOf(entry) }));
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

/**
 * The conversations of the cards an undo puts back. An undo locks them as a
 * flowchart change does, so that deleting one at the same time is either
 * seen by the undo's checks or refused because the card uses it.
 */
function conversationsOfCards(entry: {
  targetModel: string;
  restoreData: Prisma.JsonValue;
}): { targetModel: string; targetId: string }[] {
  if (entry.targetModel !== "Quest") return [];
  const restore = entry.restoreData as unknown as StoredRestore | null;
  return (restore?.rows.questNode ?? []).flatMap(({ conversationId }) =>
    conversationId
      ? [{ targetModel: "Conversation", targetId: String(conversationId) }]
      : [],
  );
}

function assertUndoable(entry: EntryRow): void {
  if (entry.operation === "UNDO") {
    throw new BadRequestException("An undo can't itself be undone.");
  }
  if (entry.undoneByEntryId) {
    throw new ConflictException("This change has already been undone.");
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
 * Refuses the undo when the record changed after this entry, other than by
 * entries of the same operation. Entries written in the same millisecond
 * share a createdAt, so the order is (createdAt, sequence).
 */
async function assertNoLaterChange(
  tx: Tx,
  entry: EntryRow & { sequence: bigint },
  operationId: string | null,
  member: { kind: OperationKind; name: string | null } | null,
): Promise<void> {
  const later = await tx.ledgerEntry.findFirst({
    where: {
      projectId: entry.projectId,
      targetModel: entry.targetModel,
      targetId: entry.targetId,
      operation: { not: "UNDO" },
      undoneByEntryId: null,
      AND: [
        newerThan(entry),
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
    select: { id: true },
  });
  if (!later) return;
  if (!member) {
    throw new ConflictException(
      "This item was changed after this entry; undo the later change first.",
    );
  }
  switch (member.kind) {
    case "rename":
      throw new ConflictException(
        `This rename can't be undone: ${member.name ?? "a record it updated"} changed after the rename, so its links can't be put back safely. Undo that change first.`,
      );
    case "other":
      throw new ConflictException(
        `This change can't be undone: ${member.name ?? "a record it changed"} changed after it. Undo that change first.`,
      );
  }
}

type OperationKind = "rename" | "other";

/**
 * What an operation is, for its undo's conflict message: a rename and the
 * reference rewrites that follow it, or another multi-record change such as
 * an era move or an MCP write call. An MCP call whose only change is a
 * rename (its other entries are the rewrites) counts as a rename.
 */
function operationKind(opener: EntryRow, members: EntryRow[]): OperationKind {
  const isRename = (entry: EntryRow) =>
    entry.operation === "UPDATE" &&
    isRenameableModel(entry.targetModel) &&
    nameIn(entry.beforeData) !== nameIn(entry.afterData);
  if (!isRename(opener)) return "other";
  if (!opener.batch) return "rename";
  // In an MCP call, every other entry must be a rewrite: an update that
  // renames nothing.
  return members.every((m) => m.operation === "UPDATE" && !isRename(m))
    ? "rename"
    : "other";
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

function nameIn(data: unknown): string | null {
  const view = data as Record<string, unknown> | null;
  const name = view?.name ?? view?.title;
  return typeof name === "string" ? referenceKey(name) : null;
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
      projectId: entry.projectId,
      operation: "UNDO",
      targetModel: entry.targetModel,
      targetId: entry.targetId,
      beforeData: json(viewOf(current)),
      afterData: Prisma.JsonNull,
      undoOfEntryId: entry.id,
      reversible: false,
      actorType: actor.type,
      actorId: actor.id,
      actorLabel: actor.label,
      actorUserId: actorUserId(actor),
    },
  });

  const claimed = await tx.ledgerEntry.updateMany({
    where: { id: entry.id, undoneByEntryId: null },
    data: { undoneByEntryId: undoEntry.id },
  });
  if (claimed.count !== 1) {
    throw new ConflictException("This change has already been undone.");
  }

  const restore = restoreOf(entry);
  let notices: string[] = [];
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
        await restoreUpdated(tx, entry, restore!, unshared);
        await recordUndoneRename(tx, entry, current);
        if (entry.targetModel === "Project") {
          notices = await restoreCalendarDates(tx, entry, current);
        }
      }
      break;
    case "DELETE":
      notices = await restoreDeleted(tx, entry, restore!, unshared);
      break;
  }
  await assertRestoredMembershipsDontOverlap(
    tx,
    entry.projectId,
    restoredMemberships(entry, restore),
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
  const undone = await tx.ledgerEntry.update({
    where: { id: undoEntry.id },
    data: {
      beforeData: json(beforeView),
      afterData: json(afterView),
      ...(replaced && {
        restoreData: replaced as unknown as Prisma.InputJsonValue,
      }),
    },
    omit: ENTRY_OMIT,
  });
  return { entry: undone, notices, replaced };
}

/**
 * Places the world's dates in the calendar an undo brought back. Dates that
 * the undone change shortened, and that no one changed since, are as before
 * it. Refuses to leave a period that ends before it starts, or memberships of
 * one character in one organization that overlap. The notices say which dates of the calendar that is gone lost a part.
 */
async function restoreCalendarDates(
  tx: Tx,
  entry: EntryRow,
  current: RecordSnapshot | null,
): Promise<string[]> {
  const { projectId } = entry;
  const was = current?.rows.project?.[0];
  if (!was) return [];
  const project = await tx.project.findUniqueOrThrow({
    where: { id: projectId },
    select: calendarSelect,
  });
  const from = statusCalendarOf(was as typeof project);
  const to = statusCalendarOf(project);
  if (!placesDatesAgain(from, to)) return [];

  const brokenBefore = await brokenPeriods(tx, projectId, from);
  const stored = entry.restoreData as unknown as StoredRestore | null;
  const { rewritten } = await placeDatesAgain(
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
  if (!rewritten.length) return [];
  const items = rewritten
    .slice(0, 5)
    .map(({ before, after }) => `"${before}" is now "${after}"`)
    .join(", ");
  const more = rewritten.length > 5 ? `, and ${rewritten.length - 5} more` : "";
  return [
    `Some dates used days or months that the earlier calendar doesn't have: ${items}${more}.`,
  ];
}

/** An entry's restore data, with the fields stored only in its view put back. */
function restoreOf(
  entry: Pick<EntryRow, "beforeData" | "restoreData">,
): RecordSnapshot | null {
  const stored = entry.restoreData as unknown as StoredRestore | null;
  return (
    stored &&
    expandStored(stored, entry.beforeData as Record<string, unknown> | null)
  );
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

/**
 * The memberships a legacy membership edit's undo deletes or puts back: the
 * organization's migrated memberships and the recorded ones, sorted by id.
 */
async function legacyMembershipIds(
  tx: Tx,
  entry: EntryRow,
  restore: RecordSnapshot,
): Promise<string[]> {
  const current = await tx.relationship.findMany({
    where: {
      projectId: entry.projectId,
      ...legacyMembershipSet(entry.targetId),
    },
    select: { id: true },
  });
  return [
    ...new Set([
      ...current.map((r) => r.id),
      ...(restore.rows.relationship ?? []).map((r) => String(r.id)),
    ]),
  ].sort();
}

/** The membership rows an entry's undo writes back. */
function restoredMemberships(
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
  return rows.filter((row) => row.kind === "membership");
}

/**
 * Locks what an undo's membership checks read, once the undo holds its
 * record locks: the memberships of any legacy membership edit (record locks,
 * as membership writes take them), then the pair of every membership the
 * undo writes back (see lockMembershipPair). Each kind is taken in sorted
 * order, records before pairs, matching relationship writes, so an undo and a
 * membership write never wait on each other in a cycle within one record.
 */
async function lockRestoredMemberships(
  tx: Tx,
  projectId: string,
  entries: EntryRow[],
): Promise<void> {
  const records = new Set<string>();
  const pairs = new Map<string, [string, string]>();
  for (const entry of entries) {
    const restore = restoreOf(entry);
    if (isLegacyMembershipEdit(entry, restore)) {
      for (const id of await legacyMembershipIds(tx, entry, restore!)) {
        records.add(id);
      }
    }
    for (const row of restoredMemberships(entry, restore)) {
      const source = String(row.sourceEntityId);
      const target = String(row.targetEntityId);
      pairs.set(`${source}:${target}`, [source, target]);
    }
  }
  for (const id of [...records].sort()) {
    await lockRecord(tx, { projectId, model: "Relationship", targetId: id });
  }
  for (const key of [...pairs.keys()].sort()) {
    const [source, target] = pairs.get(key)!;
    await lockMembershipPair(tx, projectId, source, target);
  }
}

/**
 * Refuses an undo that leaves a membership it wrote back overlapping another
 * membership of the same character and organization, the rule every
 * membership write keeps. Checked after the restore, so a period whose event
 * was deleted since is compared as restored. The caller holds the pairs'
 * locks (see lockRestoredMemberships).
 */
async function assertRestoredMembershipsDontOverlap(
  tx: Tx,
  projectId: string,
  memberships: Record<string, unknown>[],
): Promise<void> {
  if (!memberships.length) return;
  const restored = await tx.relationship.findMany({
    where: {
      id: { in: memberships.map((row) => String(row.id)) },
      kind: "membership",
    },
    include: relationshipInclude,
    orderBy: { id: "asc" },
  });
  const calendar = await loadStatusCalendar(tx, projectId);
  for (const membership of restored) {
    const overlapping = await findOverlappingMembership(
      tx,
      projectId,
      membership.sourceEntityId,
      membership.targetEntityId,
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
 * Refuses a legacy membership edit's undo (see isLegacyMembershipEdit) when
 * any membership it would delete or put back was changed after the entry,
 * so it never overwrites that change. The organization's own later entries
 * don't cover these: since the upgrade, each membership has its own history.
 * The caller holds the memberships' locks (see lockRestoredMemberships).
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
      targetId: { in: await legacyMembershipIds(tx, entry, restore) },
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
  const seen = new Set<string>();
  for (const rows of [restore.rows, restore.cascade]) {
    for (const [table, list] of Object.entries(rows)) {
      const source = SOURCE_TABLES[table as Table];
      if (!source || !list) continue;
      const [model, key] = source;
      for (const row of list) {
        const id = row[key];
        if (typeof id !== "string" || seen.has(`${model}:${id}`)) continue;
        seen.add(`${model}:${id}`);
        await reindexSource(tx, projectId, model, id);
      }
    }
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

/** The id of the transaction `tx` runs in, as ledger_entries.xactId stores it. */
async function currentTransactionId(tx: Tx): Promise<bigint> {
  const [row] = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT pg_current_xact_id()::text::bigint AS id`;
  return row!.id;
}

/**
 * What picturesItHides found: the pictures to purge, and the worlds whose
 * hidden records may have changed (changesWhatIsHidden).
 */
interface HidingFound {
  pictures: string[];
  changed: Set<string>;
}

/** The history entries a transaction has written so far. */
function entriesWrittenIn(tx: Tx, xactId: bigint) {
  return tx.ledgerEntry.findMany({
    where: { xactId },
    select: {
      projectId: true,
      targetModel: true,
      targetId: true,
      operation: true,
    },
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
