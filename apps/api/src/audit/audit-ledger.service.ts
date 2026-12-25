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
} from "../world-access/player-edits";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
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
import type { FieldDefinition, HistoryPerson } from "@loreum/types";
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
  findOverlappingMembership,
  hasMeaning,
  lockRelationshipPair,
} from "../relationships/relationship-writes";
import {
  DescribableEntry,
  DescribeContext,
  describeEntry,
  formatSources,
  EntryDescription,
  entityRefValues,
} from "./describe-entry";
import { meaningText, referenceKey, splitTarget } from "@loreum/references";
import {
  isPrefixSafeTypeName,
  isReferenceSafeName,
  PREFIX_SAFE_TYPE_NAME_MESSAGE,
  referenceSafeNameMessage,
} from "../references/name-rules";
import {
  isRenameableModel,
  isSourceModel,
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
  expandStored,
  isOutlineModel,
  isReversible,
  LedgerModel,
  legacyMembershipSet,
  lockRecord,
  lockRenames,
  RecordSnapshot,
  restoreDeleted,
  restoreOutline,
  restoreUpdated,
  StoredRestore,
  Table,
  tryLockRenames,
  Tx,
  updateViews,
  viewOf,
} from "./record-snapshot";
import { finishRestoredFact } from "../story-facts/fact-history";
import { assertHoldersLocked, holdersOf } from "../story-facts/fact-holders";
import { lockFactNames } from "../story-facts/fact-writes";
import { nameFields } from "../projects/export/field-export-names";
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
// A batch runs up to 100 writes in one transaction, and its undo as many.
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
   * `options` can give work of a batch's size a batch's time.
   */
  async transact<T>(
    audit: AuditContext | undefined,
    work: (tx: Tx, ledger: LedgerWriter) => Promise<T>,
    options: typeof TRANSACTION_OPTIONS = TRANSACTION_OPTIONS,
  ): Promise<T> {
    const batch = this.batches.getStore();
    if (batch) return work(batch.tx, batch.ledger);

    return this.retryConflicts(async () => {
      const touchedProjects = new Set<string>();
      const changedProjects = new Set<string>();
      let madePrivate: string[] = [];
      let xactId: bigint | null = null;
      let hiding: HidingFound = { pictures: [], changed: new Set() };
      let reveals: WorldRecordRevealed[] = [];
      const result = await this.prisma.$transaction(async (tx) => {
        const done = await work(
          tx,
          this.writer(tx, audit, touchedProjects, changedProjects, null),
        );
        madePrivate = await projectsMadePrivate(tx, changedProjects);
        xactId = await currentTransactionId(tx);
        const written = await entriesWrittenIn(tx, xactId);
        hiding = await this.picturesItHides(tx, written);
        reveals = await this.recordsItReveals(tx, written, hiding, audit);
        return done;
      }, options);
      await this.afterCommit(
        touchedProjects,
        madePrivate,
        xactId,
        hiding,
        reveals,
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
      let xactId: bigint | null = null;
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
          xactId = await currentTransactionId(tx);
          const written = await entriesWrittenIn(tx, xactId);
          hiding = await this.picturesItHides(tx, written);
          reveals = await this.recordsItReveals(tx, written, hiding, audit);
          return done;
        }, BATCH_TRANSACTION_OPTIONS);
        await this.afterCommit(
          touchedProjects,
          madePrivate,
          xactId,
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
   * already holds the rename lock.
   */
  private writer(
    tx: Tx,
    audit: AuditContext | undefined,
    touchedProjects: Set<string>,
    changedProjects: Set<string>,
    batch: BatchOperation | null,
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

  /** Writes one ledger entry inside the caller's transaction. */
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
        restoreData: restoreDataFor(input.operation, before, beforeView, after),
        reversible,
        actorType: actor.type,
        actorId: actor.id,
        actorLabel: actor.label,
        actorUserId: actorUserId(actor),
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
        omit: { restoreData: true },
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
      ),
      total,
    };
  }

  /**
   * The entries a player's history lists: those they made, about records they
   * can see. Of an operation, such as a rename and the links it rewrote, they
   * get its first entry and the ones that changed something they can see on
   * their own characters. An entry for a rewritten link in a secret section,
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
      omit: { restoreData: true },
    });
    if (!entry) throw new NotFoundException("Ledger entry not found");
    const [described] = await this.describe(
      projectId,
      await asSeenBy([entry], player?.visibility),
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

  /** Adds each entry's record, summary, and field changes (see describeEntry). */
  private async describe<
    T extends DescribableEntry & { actorUserId: string | null },
  >(
    projectId: string,
    entries: T[],
  ): Promise<Array<T & EntryDescription & { person: HistoryPerson | null }>> {
    if (entries.length === 0) return [];
    const personIds = [
      ...new Set(
        entries.flatMap((e) => (e.actorUserId ? [e.actorUserId] : [])),
      ),
    ];
    const [builtIn, itemTypes, project, persons] = await Promise.all([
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
    }));
  }

  /**
   * Reverses the change an entry recorded and appends an UNDO entry, in one
   * transaction. The entry is claimed with a conditional update first, so of
   * two concurrent undo requests exactly one reverses the change. Undoing the
   * first entry of an operation (a rename) also reverses the rest of it (the
   * reference rewrites); every part is checked before anything changes.
   */
  /**
   * Throws unless a player may undo the entry: it opens its operation (or
   * stands alone), they made every entry of the operation, and each one is
   * an update of a character they may still
   * edit that changed only what a player may change (isPlayerEditableChange),
   * or, after a rename of such a character, a rewrite of the links to it.
   * The fields decide, not the role the person had then: an entry they made
   * as an Author/GM that changed a status is refused, and one that changed
   * only the backstory undoes the way a player's own edit would.
   */
  async assertPlayerMayUndo(
    projectId: string,
    entryId: string,
    player: { userId: string; ownCharacterIds: ReadonlySet<string> },
  ): Promise<void> {
    const entry = await this.prisma.ledgerEntry.findFirst({
      where: { id: entryId, projectId },
      select: { operationId: true, actorUserId: true },
    });
    if (!entry || entry.actorUserId !== player.userId) {
      throw new NotFoundException("Ledger entry not found");
    }
    // Only an operation's first entry, which undoes all of it: undoing one
    // link rewrite alone would leave the rename half undone.
    if (entry.operationId !== null && entry.operationId !== entryId) {
      throw new ForbiddenException(
        "Players can undo only their own changes to their characters",
      );
    }
    const group = await this.prisma.ledgerEntry.findMany({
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
    const isRewrite = (row: (typeof group)[number]) =>
      rename !== undefined &&
      row.operation === "UPDATE" &&
      isLinkRewrite(row, rename);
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

  async undo(viewer: WorldViewer, entryId: string, actor: AuditContext) {
    const projectId = viewer.project.id;
    // An undo can rename the world or change its visibility; the wiki pages
    // of the address it had then need their own refresh (see afterCommit).
    const wikiBefore = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { slug: true, visibility: true },
    });
    const result = await this.undoEntry(viewer, entryId, actor);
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
  ) {
    const projectId = viewer.project.id;
    const entryId = await this.entryToUndo(projectId, requestedId);
    const retained = await this.retainedFilter(projectId);
    const requested = await this.prisma.ledgerEntry.findFirst({
      where: { id: entryId, projectId },
      select: { batch: true },
    });
    const undo = async (tx: Tx, ledger: LedgerWriter) => {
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
          operationId: true,
          restoreData: true,
        },
      });
      if (!found) throw new NotFoundException("Ledger entry not found");
      // Undoing a rename changes names and rewrites text like a rename does,
      // so it queues behind other renames the same way.
      if (found.operationId === entryId) await lockRenames(tx, projectId);

      // Waits for any write or undo in flight on the records this undo
      // changes, so the checks below see their committed results. An
      // operation's entries were all written in one transaction and never
      // change, so they can be read before locking; locking them all up
      // front, in the order writes use, keeps the undo from deadlocking
      // with a write that holds one of them.
      const members =
        found.operationId === entryId
          ? await tx.ledgerEntry.findMany({
              where: { projectId, operationId: entryId, id: { not: entryId } },
              select: { targetModel: true, targetId: true, restoreData: true },
            })
          : [];
      const changing = [found, ...members];
      const factIds = changing.flatMap(({ targetModel, targetId }) =>
        targetModel === "StoryFact" ? [targetId] : [],
      );
      const locked = [
        ...changing.flatMap((ref) => [
          ref,
          ...conversationsOfCards(ref),
          ...factsOfUses(ref),
        ]),
        // A fact's earlier name is written into everything that uses it.
        ...(await holdersOf(tx, factIds)),
      ];
      for (const ref of locked.sort(compareLockOrder)) {
        await lockRecord(tx, refOf(projectId, ref));
      }
      if (changing.some(({ targetModel }) => USES_FACTS.has(targetModel))) {
        await lockFactNames(tx, projectId);
        await assertHoldersLocked(tx, factIds, locked);
      }
      const entry = await tx.ledgerEntry.findFirstOrThrow({
        where: { id: entryId, projectId },
        omit: { sequence: false },
      });
      assertUndoable(entry);

      const group =
        entry.operationId === entry.id
          ? await tx.ledgerEntry.findMany({
              where: {
                projectId,
                operationId: entry.id,
                id: { not: entry.id },
                operation: { not: "UNDO" },
                undoneByEntryId: null,
              },
              omit: { sequence: false },
              // Newest first: a batch may create a record and then change
              // it, or create a chapter in a work it created.
              orderBy: { sequence: "desc" },
            })
          : [];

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
      await lockRestoredPairs(tx, projectId, [...group, entry]);
      const species = await speciesBeforeUndo(tx, projectId, [entry, ...group]);
      if ([entry, ...group].some((e) => e.targetModel === "Project")) {
        ledger.projectChanged(projectId);
      }
      for (const { targetModel, targetId } of [entry, ...group]) {
        // The undo may remove a field that the previous release added.
        if (targetModel === "ItemType" || targetModel === "EntityFieldSchema") {
          await nameFields(tx, projectId, targetId);
        }
      }
      for (const member of group) {
        await reverseEntry(tx, ledger, member, actor);
      }
      const undone = await reverseEntry(tx, ledger, entry, actor);
      if (species) await assertUndoKeepsSpecies(tx, projectId, species);
      return undone;
    };
    return this.transact(
      actor,
      undo,
      requested?.batch ? BATCH_TRANSACTION_OPTIONS : TRANSACTION_OPTIONS,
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
    xactId: bigint | null,
    hiding: HidingFound,
    reveals: readonly WorldRecordRevealed[],
  ) {
    this.announcePrivate(madePrivate);
    // What readers may see can change with any write, an undo included.
    const changed = new Set(touchedProjects);
    if (xactId !== null) {
      for (const projectId of await this.projectsWrittenIn(xactId)) {
        changed.add(projectId);
      }
    }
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
    for (const reveal of reveals) {
      this.events.emit(WORLD_RECORD_REVEALED_EVENT, reveal);
    }
    for (const projectId of changed) {
      this.schedulePrune(projectId);
      this.wikiRevalidation.projectChanged(projectId);
      this.events.emit(WORLD_ACTIVITY_EVENT, {
        projectId,
      } satisfies WorldActivity);
      // The count changes only with what is hidden.
      if (hiding.changed.has(projectId)) {
        await this.refreshHiddenRecordCount(projectId);
      }
    }
  }

  /** The worlds a committed transaction wrote history entries for. */
  private async projectsWrittenIn(xactId: bigint): Promise<string[]> {
    const rows = await this.prisma.ledgerEntry.findMany({
      where: { xactId },
      distinct: ["projectId"],
      select: { projectId: true },
    });
    return rows.map((row) => row.projectId);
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
  return compactForStorage(
    restore,
    beforeView,
    operation === "UPDATE" ? after : null,
  ) as unknown as Prisma.InputJsonValue;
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

/**
 * The facts of the conditions and outcomes an undo puts back, locked for the
 * same reason as conversationsOfCards.
 */
function factsOfUses(entry: {
  restoreData: Prisma.JsonValue;
}): { targetModel: string; targetId: string }[] {
  const restore = entry.restoreData as unknown as StoredRestore | null;
  const uses = restore?.storyFacts?.rows.storyFactUse ?? [];
  return [...new Set(uses.map(({ factId }) => String(factId)))].map(
    (targetId) => ({ targetModel: "StoryFact", targetId }),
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
): boolean {
  if (!isSourceModel(entry.targetModel)) return false;
  const before = entry.beforeData as Record<string, unknown> | null;
  const after = entry.afterData as Record<string, unknown> | null;
  if (!before || !after) return false;
  const names = new Set([referenceKey(rename.from), referenceKey(rename.to)]);
  // Each link to either name reads "[[@]]", keeping its shown text.
  const sameLinks = (text: string) =>
    text.replace(LINK, (link: string, target: string, shown = "") =>
      names.has(referenceKey(splitTarget(target).name))
        ? `[[@${shown}]]`
        : link,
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

/** Reverses one entry: appends its UNDO entry, claims it, and restores. */
async function reverseEntry(
  tx: Tx,
  ledger: LedgerWriter,
  entry: EntryRow & { sequence: bigint },
  actor: AuditContext,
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
        await restoreUpdated(tx, ledger, entry, restore!);
        await recordUndoneRename(tx, entry, current);
      }
      break;
    case "DELETE":
      await restoreDeleted(tx, ledger, entry, restore!);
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
  const restored = restoredRelationships(entry, restore);
  await assertRestoredMembershipsDontOverlap(
    tx,
    entry.projectId,
    restored.filter((row) => row.kind === "membership"),
  );
  await assertRestoredMeaningsAreNew(
    tx,
    entry.projectId,
    restored.filter((row) => row.meaning),
  );
  if (entry.targetModel === "EntityFieldSchema") {
    await assertKindsStillDefined(tx, entry.projectId, entry.targetId);
  }
  // An outline restore moves records without changing their text.
  if (restore && !isOutlineModel(entry.targetModel)) {
    await reindexRestored(tx, entry.projectId, restore);
  }

  const [beforeView, afterView] = updateViews(
    current,
    await captureRecord(tx, ref, { dependents: false }),
  );
  return tx.ledgerEntry.update({
    where: { id: undoEntry.id },
    data: { beforeData: json(beforeView), afterData: json(afterView) },
    omit: { restoreData: true },
  });
}

/** An entry's restore data, with the fields stored only in its view put back. */
function restoreOf(entry: EntryRow): RecordSnapshot | null {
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

/**
 * What assertUndoKeepsSpecies compares with once these entries are undone,
 * or null when none of them can take a species from a character.
 */
async function speciesBeforeUndo(
  tx: Tx,
  projectId: string,
  entries: EntryRow[],
): Promise<SpeciesBeforeUndo | null> {
  const deleted = entries
    .filter(
      ({ operation, targetModel, afterData }) =>
        operation === "CREATE" &&
        targetModel === "Entity" &&
        (afterData as { type?: unknown } | null)?.type === "ITEM",
    )
    .map((entry) => ({
      id: entry.targetId,
      name: nameOfView(entry.afterData) ?? "a species",
    }));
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
    for (const row of restoredRelationships(entry, restore)) {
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
    await lockRelationshipPair(tx, projectId, source, target);
  }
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
  const restored = await tx.relationship.findMany({
    where: {
      id: { in: memberships.map((row) => String(row.id)) },
      kind: "membership",
    },
    include: relationshipInclude,
    orderBy: { id: "asc" },
  });
  const { mode } = await loadStatusCalendar(tx, projectId);
  for (const membership of restored) {
    const overlapping = await findOverlappingMembership(
      tx,
      projectId,
      membership.sourceEntityId,
      membership.targetEntityId,
      relationshipPeriod(membership, mode),
      membership.id,
      mode,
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
  if (!relationships.length) return;
  const restored = await tx.relationship.findMany({
    where: { id: { in: relationships.map((row) => String(row.id)) } },
    include: relationshipInclude,
    orderBy: { id: "asc" },
  });
  for (const row of restored) {
    if (!row.meaning) continue;
    if (await hasMeaning(tx, projectId, { ...row, meaning: row.meaning })) {
      throw new ConflictException(
        `This change can't be undone: the world already has a relationship that says ${meaningText(row.meaning, row.sourceEntity.name, row.targetEntity.name)}.`,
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
const BOOKKEEPING_PROJECT_FIELDS = new Set(["updatedAt", "hiddenRecordCount"]);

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
