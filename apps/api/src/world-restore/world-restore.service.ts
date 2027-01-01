import { createHash } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import {
  RESTORE_PAGE,
  type HistoryChange,
  type HistoryPerson,
  type RestoreChoices,
  type RestoreFlag,
  type RestoreHeading,
  type RestoreReach,
  type RestoreRecordList,
  type RestoreStatus,
  type WorldRestore as WorldRestoreView,
} from "@loreum/types";
import {
  Prisma,
  type WorldRestore,
  type WorldRestoreStatus,
} from "../../generated/prisma/client";
import {
  AuditLedgerService,
  type RestoreFollowUp,
  RestoreNeedsConfirming,
} from "../audit/audit-ledger.service";
import { auditContextFromUser } from "../audit/audit.types";
import type { Tx } from "../audit/record-snapshot";
import {
  historyMark,
  planRestore,
  type RestoreDecisions,
  type RestorePlan,
} from "../audit/restore-plan";
import {
  HistoryGap,
  type Moment,
  momentBefore,
  momentOf,
  MomentTooFar,
  reachOf,
  RESTORE_LIMITS,
  UNDO_LIMITS,
  undoneMoments,
} from "../audit/world-moments";
import {
  pauseWorld,
  resumeWorld,
  stopStatementsAfter,
} from "../audit/world-pause";
import { SecretsNotIndexed } from "../audit/words-now-secret";
import { canonical, ownerKey } from "../audit/world-rows";
import { EntitlementsService } from "../billing/entitlements.service";
import { Clock } from "../common/clock";
import {
  isLockTimeout,
  isTransactionTimeout,
} from "../common/database-conflicts";
import { omit } from "../common/utils/omit";
import { PrismaService } from "../prisma/prisma.service";
import { WorldAccessService } from "../world-access/world-access.service";
import type { WorldViewer } from "../world-access/world-viewer";
import { RestoreJobs } from "./restore-jobs";
import { RestoreWorkerPresence } from "./restore-worker-presence";
import {
  type PreviewRecord,
  personsOf,
  type StoredPreview,
  writePreview,
} from "./restore-preview";
import {
  WORLD_RESTORE_JOB_EVENT,
  type WorldRestoreJob,
} from "./world-restore-events";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** How long a preview is kept. */
const PREVIEW_MS = DAY_MS;
/**
 * What a world can do in a day. Undoing a restore, and undoing that again, has
 * the same limits of its own.
 */
const DAILY = { previews: 10, restores: 5 };
/**
 * A restore can always be undone once. Past the day's previews of undos, one
 * for that can be started this often.
 */
const UNDO_AGAIN_MS = 10 * MINUTE_MS;
/** How long changes are refused at most, while or before a restore is made. */
const PAUSE_MS = 5 * MINUTE_MS;
/** Who changed something this recently is shown as writing now. */
const WRITING_MS = 5 * MINUTE_MS;
/** A job that hasn't changed its restore for this long was lost. */
const LOST_MS = 30 * MINUTE_MS;
/**
 * A restore that no job works on is ended after this long. The queue can fail a
 * job without telling us, for example when the worker stops right then. A job
 * is queued a moment after its restore waits for it.
 */
const NO_JOB_MS = MINUTE_MS;
/** What follows a restore, such as telling open pages, is tried again after. */
const FOLLOW_UP_MS = 10 * MINUTE_MS;

/**
 * One consistent state of the world. Two such steps and the wait for the
 * world are what a process that stops waits for (see
 * ops/deploy/ecosystem.config.cjs).
 */
const PLANNING = {
  isolationLevel: "RepeatableRead",
  maxWait: 10_000,
  timeout: 2 * MINUTE_MS,
} as const;

const OPEN: WorldRestoreStatus[] = ["PLANNING", "READY", "APPLYING"];

const MESSAGE = {
  failed:
    "Something went wrong at Loreum, and it was reported to us. Nothing in the world was changed.",
  gap: "The history doesn't hold everything that this moment needs. Choose a later one. Nothing in the world was changed.",
  rights:
    "The person who confirmed this restore isn't an admin of the world any more. Nothing in the world was changed.",
  tooSlow:
    "This took longer than Loreum allows, so it was stopped. Nothing in the world was changed. Try again, and choose a later moment if it is stopped again.",
  busy: "Others were changing the world the whole time, so it couldn't be restored. Try again when it is quieter. Nothing in the world was changed.",
  notIndexed:
    "Loreum is still preparing the search index, which it needs to look for secrets. Try again in a while. Nothing in the world was changed.",
  taken:
    "A part of a record can't come back any more, so the preview is new. Look through it again.",
  expired:
    "This preview has expired. Start another one from the history of the world.",
  tooOld:
    "The history of this world doesn't go back to this time any more. Choose a later one.",
  changed:
    "The world was changed after this preview was made, so the preview is new. Look through it again.",
  held: "The world was changed after this preview was made, so the preview is new. Look through it again. Changes are held back for a few minutes, so you have time to confirm.",
  readers:
    "Readers could also read what is listed below, because something that hid it goes away. Confirm again if that is what you want.",
};

/**
 * Restores of a world to an earlier moment, from the preview to the result.
 * The jobs of the "world-restore" queue work out a preview and restore the
 * world. A preview is kept as text for the author to read; its changes aren't
 * stored, because the same history and choices give the same ones again.
 */
@Injectable()
export class WorldRestoreService {
  private readonly logger = new Logger(WorldRestoreService.name);

  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private entitlements: EntitlementsService,
    private worldAccess: WorldAccessService,
    private events: EventEmitter2,
    private clock: Clock,
    private worker: RestoreWorkerPresence,
    private jobs: RestoreJobs,
  ) {}

  async reach(projectId: string): Promise<RestoreReach> {
    await this.closeStale(projectId);
    const [{ since }, open] = await Promise.all([
      this.auditLedger.restoreReach(projectId),
      this.prisma.worldRestore.findFirst({
        where: { projectId, status: { in: OPEN } },
        select: { id: true },
      }),
    ]);
    return {
      since: since?.toISOString() ?? null,
      openRestoreId: open?.id ?? null,
    };
  }

  /** Starts the preview of a restore. */
  async create(
    { project, principal }: WorldViewer,
    { at, beforeEntryId }: { at?: string; beforeEntryId?: string },
  ): Promise<WorldRestoreView> {
    if ((at === undefined) === (beforeEntryId === undefined)) {
      throw new BadRequestException(
        "Send either a time or a history entry, and not both.",
      );
    }
    await this.entitlements.assertProjectWritable(this.prisma, project.id);
    await this.worker.assertRunning();
    await this.closeStale(project.id);
    const moment = await this.findMoment(project.id, at, beforeEntryId);
    const undoneRestoreId = beforeEntryId
      ? await this.restoreOf(project.id, beforeEntryId)
      : null;
    await this.assertWithinDay(project.id, "previews", undoneRestoreId);
    const next = await this.auditLedger.listedEntry(
      project.id,
      moment.nextEntryId,
    );
    const now = this.clock.now();
    let id: string;
    try {
      ({ id } = await this.prisma.worldRestore.create({
        data: {
          projectId: project.id,
          userId: principal.userId,
          at: moment.at,
          afterSequence: moment.after,
          before: next.summary,
          undoneRestoreId,
          createdAt: now,
          expiresAt: new Date(now.getTime() + PREVIEW_MS),
        },
        select: { id: true },
      }));
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException(
          "Another restore of this world is open. Finish or cancel it first.",
        );
      }
      throw error;
    }
    await this.queueOr({ name: "plan-restore", restoreId: id }, "FAILED");
    return this.get(project.id, id);
  }

  async get(projectId: string, id: string): Promise<WorldRestoreView> {
    await this.closeStale(projectId);
    return this.view(await this.rowOf(projectId, id));
  }

  /** Some of the records that the preview lists. */
  async records(
    projectId: string,
    id: string,
    filter: {
      heading?: RestoreHeading;
      kind?: string;
      flag?: RestoreFlag;
      q?: string;
      offset?: number;
    },
  ): Promise<RestoreRecordList> {
    const { status } = await this.rowOf(projectId, id);
    // While it is worked out again, the list has parts of two previews.
    if (status !== "READY") return { records: [], total: 0 };
    const where: Prisma.WorldRestoreRecordWhereInput = {
      restoreId: id,
      heading: filter.heading,
      kind: filter.kind,
      ...(filter.flag && { flags: { has: filter.flag } }),
      ...(filter.q?.trim() && {
        name: { contains: filter.q.trim(), mode: "insensitive" },
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.worldRestoreRecord.findMany({
        where,
        orderBy: [{ kind: "asc" }, { name: "asc" }, { position: "asc" }],
        skip: filter.offset ?? 0,
        take: RESTORE_PAGE,
      }),
      this.prisma.worldRestoreRecord.count({ where }),
    ]);
    return {
      records: rows.map((row) => ({
        id: row.record,
        heading: row.heading as RestoreHeading,
        record: { kind: row.kind, name: row.name },
        flags: row.flags as RestoreFlag[],
        parts: row.parts,
        changes: row.changes as unknown as HistoryChange[],
      })),
      total,
    };
  }

  /**
   * Stores what the author decided. A job works out the preview again after
   * another version of a text that was being written was chosen, and, once
   * every text with words of a secret is decided on, when other texts stay than
   * those the preview was worked out with.
   */
  async choose(
    projectId: string,
    id: string,
    { sittings = {}, texts = {} }: RestoreChoices,
  ): Promise<WorldRestoreView> {
    const row = await this.rowOf(projectId, id);
    const preview = this.readyPreview(row);
    assertChoices(sittings, ["after", "before"], preview.sittings, "id");
    assertChoices(texts, ["restore", "keep"], preview.exposures, "key");
    const chosen = row.choices as RestoreChoices;
    const choices: RestoreChoices = {
      sittings: { ...chosen.sittings, ...sittings },
      texts: { ...chosen.texts, ...texts },
    };
    const isDecided = preview.exposures.every(({ key }) => choices.texts![key]);
    const planAgain =
      preview.sittings.some(
        ({ id: sitting }) =>
          (choices.sittings![sitting] ?? "after") !==
          (chosen.sittings?.[sitting] ?? "after"),
      ) ||
      (isDecided &&
        preview.exposures.some(
          ({ key }) =>
            (choices.texts![key] === "keep") !==
            preview.keptTexts.includes(key),
        ));
    if (planAgain) await this.worker.assertRunning();
    await this.move(id, "READY", {
      choices: choices as Prisma.InputJsonValue,
      message: null,
      ...(planAgain && { status: "PLANNING" }),
    });
    if (planAgain) {
      await this.queueOr({ name: "plan-restore", restoreId: id }, "FAILED");
    }
    return this.get(projectId, id);
  }

  /** Confirms the preview that `seen` names, and starts the restore. */
  async apply(
    { project, principal }: WorldViewer,
    id: string,
    seen: string,
  ): Promise<WorldRestoreView> {
    const row = await this.rowOf(project.id, id);
    if (row.status === "READY" && row.expiresAt <= this.clock.now()) {
      throw new ConflictException(MESSAGE.expired);
    }
    const preview = this.readyPreview(row);
    if (seen !== seenOf(row)) {
      throw new ConflictException(
        "The preview is another one by now. Load the page again and look through it.",
      );
    }
    if (preview.unexplained.length) {
      throw new ConflictException(
        "The world can't be restored to this moment, because the history doesn't explain some of its records. Choose a later moment.",
      );
    }
    if (preview.taken.length) {
      throw new ConflictException(
        "The world can't be restored to this moment, because a part of some records can't come back. Choose another moment.",
      );
    }
    // The world may have a plan now that keeps less history.
    const reach = await this.auditLedger.restoreReach(project.id);
    if (reach.after > row.afterSequence) {
      throw new ConflictException(MESSAGE.tooOld);
    }
    const choices = row.choices as RestoreChoices;
    if (preview.exposures.some(({ key }) => !choices.texts?.[key])) {
      throw new BadRequestException(
        "Decide first about each text that would show words of a secret.",
      );
    }
    const world = await this.prisma.project.findUniqueOrThrow({
      where: { id: project.id },
      select: { readOnlySince: true },
    });
    this.entitlements.assertNotReadOnly(world);
    await this.assertWithinDay(project.id, "restores", row.undoneRestoreId);
    await this.worker.assertRunning();
    await this.move(id, "READY", {
      status: "APPLYING",
      userId: principal.userId,
      message: null,
    });
    await this.queueOr({ name: "apply-restore", restoreId: id }, "READY");
    return this.get(project.id, id);
  }

  /** Ends a preview. A restore that is being made can't be stopped. */
  async cancel(projectId: string, id: string): Promise<void> {
    await this.rowOf(projectId, id);
    const { count } = await this.prisma.worldRestore.updateMany({
      where: { id, status: { in: ["PLANNING", "READY"] } },
      data: { status: "CANCELED", preview: Prisma.DbNull },
    });
    if (!count) {
      throw new ConflictException(
        "This restore can't be canceled any more. Load the page again.",
      );
    }
    await this.forget(projectId, id);
  }

  // ── Jobs ──

  /** Works out the preview. Runs again safely after a crash. */
  async runPlan(id: string): Promise<void> {
    const row = await this.prisma.worldRestore.findUnique({ where: { id } });
    if (row?.status !== "PLANNING") return;
    await this.prisma.worldRestoreRecord.deleteMany({
      where: { restoreId: id },
    });
    const store = async (records: PreviewRecord[]) => {
      await this.prisma.worldRestoreRecord.createMany({
        data: records.map((record) => ({ ...record, restoreId: id })),
      });
    };
    const planned = await this.orFail(row, () =>
      this.withPlan(row, async (tx, plan, mark) => ({
        mark,
        preview: await writePreview(tx, {
          projectId: row.projectId,
          moment: { after: row.afterSequence, at: row.at },
          plan,
          describe: (changes) =>
            this.auditLedger.describeChanges(row.projectId, changes),
          store,
        }),
      })),
    );
    if (!planned) return;
    // Nobody can confirm it, so nothing is gained by holding changes back.
    const mustOpen =
      planned.preview.unexplained.length > 0 ||
      planned.preview.taken.length > 0;
    const { count } = await this.prisma.worldRestore.updateMany({
      where: { id, status: "PLANNING" },
      data: {
        status: "READY",
        ...(mustOpen &&
          row.message === MESSAGE.held && { message: MESSAGE.changed }),
        seen: planned.mark,
        preview: {
          ...planned.preview,
          keptTexts: [...decisionsOf(row.choices as RestoreChoices).keepTexts],
          alsoReadable:
            (row.preview as StoredPreview | null)?.alsoReadable ?? [],
        } as unknown as Prisma.InputJsonValue,
      },
    });
    // It was canceled meanwhile.
    if (!count) return this.forget(row.projectId, id);
    if (mustOpen) await resumeWorld(this.prisma, row.projectId, id);
  }

  /**
   * Restores the world, or changes nothing. A job that runs again after a
   * crash starts from the beginning, or finds the restore done and does what
   * is left to do after it.
   */
  async runApply(id: string): Promise<void> {
    const row = await this.prisma.worldRestore.findUnique({
      where: { id },
      include: { user: { select: { id: true, username: true } } },
    });
    if (row?.status === "DONE") return this.followUp(row);
    if (row?.status !== "APPLYING") return;
    const { projectId, user } = row;
    if (!user || !(await this.isStillAdmin(projectId, user.id))) {
      return this.end(row, "FAILED", MESSAGE.rights);
    }

    // Worked out before the world is paused, which takes much of the time.
    const planned = await this.orFail(row, () =>
      this.withPlan(row, async (_tx, plan, mark) => ({ plan, mark })),
    );
    if (!planned) return;
    const { plan } = planned;
    const { texts = {} } = row.choices as RestoreChoices;
    // The new preview can't be confirmed either, so nothing is held back.
    if (plan.taken.length || plan.unexplained.length) {
      await resumeWorld(this.prisma, projectId, id);
      return this.planAgain(
        row,
        plan.taken.length ? MESSAGE.taken : MESSAGE.changed,
      );
    }
    if (!(await this.pause(row))) return;
    let isHeld = false;
    try {
      if (
        planned.mark !== row.seen ||
        plan.exposures.some(({ record }) => !texts[ownerKey(record)])
      ) {
        throw new RestoreNeedsConfirming(null);
      }
      await this.auditLedger.restoreWorld({
        projectId,
        restoreId: id,
        actor: auditContextFromUser(user),
        plan,
        mark: planned.mark,
        accepted: new Set(row.accepted),
        finish: (tx, followUp) => this.finish(tx, row, followUp),
      });
    } catch (error) {
      if (
        error instanceof MomentTooFar ||
        error instanceof ForbiddenException
      ) {
        return await this.end(row, "FAILED", error.message);
      }
      const message = stoppedBy(error);
      if (message) return await this.end(row, "FAILED", message);
      if (!(error instanceof RestoreNeedsConfirming)) throw error;
      await this.askAgain(row, error.gained);
      isHeld = true;
    } finally {
      if (!isHeld) await resumeWorld(this.prisma, projectId, id);
    }
    if (!isHeld) await this.followUp(await this.rowOf(projectId, id));
  }

  private async isStillAdmin(
    projectId: string,
    userId: string,
  ): Promise<boolean> {
    try {
      await this.worldAccess.resolveById(projectId, { userId }, "admin");
      return true;
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500) {
        return false;
      }
      throw error;
    }
  }

  /** Tells everything else of a restore that was made, once at least. */
  private async followUp({
    id,
    projectId,
    followUp,
  }: Pick<WorldRestore, "id" | "projectId" | "followUp">): Promise<void> {
    if (!followUp) return;
    await this.auditLedger.followRestore(
      projectId,
      followUp as unknown as RestoreFollowUp,
    );
    await this.prisma.worldRestore.updateMany({
      where: { id },
      data: { followUp: Prisma.DbNull },
    });
  }

  /** Tells the author that a job failed for good. */
  async giveUp({ restoreId }: WorldRestoreJob, error: Error): Promise<void> {
    const row = await this.prisma.worldRestore.findUnique({
      where: { id: restoreId },
    });
    if (row && (row.status === "PLANNING" || row.status === "APPLYING")) {
      await this.end(row, "FAILED", stoppedBy(error) ?? MESSAGE.failed);
    }
  }

  /** Deletes previews that came to nothing. Restores that were made stay. */
  async sweep(): Promise<number> {
    await this.closeStale();
    const unfinished = await this.prisma.worldRestore.findMany({
      where: {
        status: "DONE",
        followUp: { not: Prisma.DbNull },
        updatedAt: { lt: new Date(this.clock.now().getTime() - FOLLOW_UP_MS) },
      },
    });
    for (const row of unfinished) {
      await this.orLog(row, () => this.followUp(row));
    }
    const { count } = await this.prisma.worldRestore.deleteMany({
      where: {
        status: { in: ["FAILED", "CANCELED"] },
        expiresAt: { lt: this.clock.now() },
      },
    });
    return count;
  }

  // ── Parts of these ──

  private async findMoment(
    projectId: string,
    at: string | undefined,
    beforeEntryId: string | undefined,
  ): Promise<Moment> {
    const reach = await this.auditLedger.restoreReach(projectId);
    if (!reach.since) {
      throw new BadRequestException(
        "There is no earlier moment to restore this world to yet.",
      );
    }
    let firstId: string | undefined;
    if (beforeEntryId !== undefined) {
      const entry = await this.auditLedger.listedEntry(
        projectId,
        beforeEntryId,
      );
      const cut = reach.cutImport;
      if (
        cut &&
        cut.importId === entry.import?.importId &&
        cut.isUndo === entry.import.isUndo
      ) {
        throw new BadRequestException(
          "The history doesn't hold the beginning of this import any more, so the world can't be restored to before it.",
        );
      }
      firstId = entry.id;
    }
    const moment =
      firstId !== undefined
        ? await momentBefore(this.prisma, projectId, firstId, reach)
        : await momentOf(this.prisma, projectId, new Date(at!), reach);
    if (moment) return moment;
    if (beforeEntryId !== undefined || new Date(at!) < reach.since) {
      throw new BadRequestException(
        `This world can be restored to ${reach.since.toISOString()} at the earliest.`,
      );
    }
    throw new BadRequestException("Nothing was changed since then.");
  }

  /** The restore that wrote the entry, if one did. */
  private async restoreOf(
    projectId: string,
    entryId: string,
  ): Promise<string | null> {
    const entry = await this.prisma.ledgerEntry.findFirst({
      where: { id: entryId, projectId },
      select: { restoreId: true },
    });
    return entry?.restoreId ?? null;
  }

  private async assertWithinDay(
    projectId: string,
    what: keyof typeof DAILY,
    undoneRestoreId: string | null,
  ): Promise<void> {
    const now = this.clock.now().getTime();
    const alike = {
      projectId,
      undoneRestoreId: undoneRestoreId ? { not: null } : null,
      ...(what === "restores" && { status: "DONE" as const }),
    };
    const count = await this.prisma.worldRestore.count({
      where: { ...alike, createdAt: { gt: new Date(now - DAY_MS) } },
    });
    if (count < DAILY[what]) return;
    const refuse = (message: string) => {
      throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
    };
    if (undoneRestoreId && (await this.isFirstUndo(undoneRestoreId))) {
      if (what === "restores") return;
      const recent = await this.prisma.worldRestore.count({
        where: {
          ...alike,
          createdAt: { gt: new Date(now - UNDO_AGAIN_MS) },
        },
      });
      if (!recent) return;
      refuse(
        "This world had many previews of undoing a restore today. You can start another one in a few minutes.",
      );
    }
    if (undoneRestoreId) {
      refuse(
        what === "previews"
          ? `A world can have ${DAILY.previews} previews of undoing a restore a day. Try again tomorrow.`
          : `Restores of a world can be undone ${DAILY.restores} times a day. Try again tomorrow.`,
      );
    }
    refuse(
      what === "previews"
        ? `A world can have ${DAILY.previews} previews of a restore a day. Try again tomorrow.`
        : `A world can be restored ${DAILY.restores} times a day. Try again tomorrow.`,
    );
  }

  /** Whether the restore isn't an undo itself and was never undone. */
  private async isFirstUndo(undoneRestoreId: string): Promise<boolean> {
    const others = await this.prisma.worldRestore.count({
      where: {
        OR: [
          { id: undoneRestoreId, undoneRestoreId: { not: null } },
          { undoneRestoreId, status: "DONE" },
        ],
      },
    });
    return others === 0;
  }

  private async withPlan<T>(
    row: WorldRestore,
    use: (tx: Tx, plan: RestorePlan, mark: string) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await stopStatementsAfter(tx, PLANNING.timeout);
      const mark = await historyMark(tx, row.projectId);
      // The history can have lost what the moment needs since it was chosen.
      const reach = await reachOf(tx, row.projectId, null);
      if (reach.after > row.afterSequence) throw new HistoryGap(MESSAGE.gap);
      const plan = await planRestore(
        tx,
        row.projectId,
        { after: row.afterSequence },
        decisionsOf(row.choices as RestoreChoices),
        limitsOf(row),
      );
      return use(tx, plan, mark);
    }, PLANNING);
  }

  /** Ends the restore for a reason that trying again wouldn't change. */
  private async orFail<T>(
    row: WorldRestore,
    work: () => Promise<T>,
  ): Promise<T | null> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof MomentTooFar) {
        await this.end(row, "FAILED", error.message);
        return null;
      }
      if (error instanceof HistoryGap) {
        this.logger.error(`Restore ${row.id}: ${error.message}`);
        await this.end(row, "FAILED", MESSAGE.gap);
        return null;
      }
      if (error instanceof SecretsNotIndexed) {
        await this.end(row, "FAILED", MESSAGE.notIndexed);
        return null;
      }
      const message = stoppedBy(error);
      if (message) {
        this.logger.error(`Restore ${row.id}: ${(error as Error).message}`);
        await this.end(row, "FAILED", message);
        return null;
      }
      throw error;
    }
  }

  /** The last step of the restore's transaction. */
  private async finish(
    tx: Tx,
    { id, projectId }: Pick<WorldRestore, "id" | "projectId">,
    followUp: RestoreFollowUp,
  ): Promise<void> {
    const { count } = await tx.worldRestore.updateMany({
      where: { id, status: "APPLYING" },
      data: {
        status: "DONE",
        preview: Prisma.DbNull,
        message: null,
        followUp: followUp as unknown as Prisma.InputJsonValue,
      },
    });
    if (!count) throw new Error(`Restore ${id} was ended by something else`);
    await tx.worldRestoreRecord.deleteMany({ where: { restoreId: id } });
    // With the restore saved, authors can go on at once.
    await resumeWorld(tx, projectId, id);
  }

  /**
   * Nothing was restored: the author has to look again. The world stays
   * paused for a while, or a busy one could never be restored.
   */
  private async askAgain(
    row: WorldRestore,
    gained: { id: string; name: string }[] | null,
  ): Promise<void> {
    if (!gained) return this.planAgain(row, MESSAGE.held);
    const names = gained.map(({ name }) => name);
    await this.move(row.id, "APPLYING", {
      status: "READY",
      message: MESSAGE.readers,
      accepted: gained.map(({ id }) => id),
      preview: {
        ...(row.preview as unknown as StoredPreview),
        alsoReadable: names,
      } as unknown as Prisma.InputJsonValue,
    });
  }

  private async planAgain(
    { id }: Pick<WorldRestore, "id">,
    message: string,
  ): Promise<void> {
    await this.move(id, "APPLYING", { status: "PLANNING", message });
    await this.queueOr({ name: "plan-restore", restoreId: id }, "FAILED");
  }

  private pause({
    id,
    projectId,
  }: Pick<WorldRestore, "id" | "projectId">): Promise<boolean> {
    const until = new Date(this.clock.now().getTime() + PAUSE_MS);
    return pauseWorld(this.prisma, projectId, id, until);
  }

  private async end(
    { id, projectId }: Pick<WorldRestore, "id" | "projectId">,
    status: "FAILED",
    message: string,
  ): Promise<void> {
    await this.prisma.worldRestore.updateMany({
      where: { id, status: { in: OPEN } },
      data: { status, message, preview: Prisma.DbNull },
    });
    await this.forget(projectId, id);
  }

  /** Deletes the records of a preview that ended, and opens the world. */
  private async forget(projectId: string, id: string): Promise<void> {
    await this.prisma.worldRestoreRecord.deleteMany({
      where: { restoreId: id },
    });
    await resumeWorld(this.prisma, projectId, id);
  }

  /** Ends a restore, unless it has gone on since this row was read. */
  private async endUnchanged(
    { id, projectId, status, updatedAt }: WorldRestore,
    data: Pick<WorldRestore, "status" | "message">,
  ): Promise<void> {
    const { count } = await this.prisma.worldRestore.updateMany({
      where: { id, status, updatedAt },
      data: { ...data, preview: Prisma.DbNull },
    });
    if (count) await this.forget(projectId, id);
  }

  /** Ends previews that expired, and restores whose job was lost. */
  private async closeStale(projectId?: string): Promise<void> {
    const now = this.clock.now();
    const found = await this.prisma.worldRestore.findMany({
      where: {
        projectId,
        OR: [
          { status: "READY", expiresAt: { lt: now } },
          {
            status: { in: ["PLANNING", "APPLYING"] },
            updatedAt: { lt: new Date(now.getTime() - NO_JOB_MS) },
          },
        ],
      },
    });
    const working = found.some(({ status }) => status !== "READY")
      ? await this.restoresWithJob()
      : null;
    const lost = new Date(now.getTime() - LOST_MS);
    const stale = found.filter(
      ({ id, status, updatedAt }) =>
        status === "READY" || updatedAt < lost || (working && !working.has(id)),
    );
    for (const row of stale) {
      await this.orLog(row, () =>
        // Its job can have finished since the row was read, or its author
        // gone on with it.
        this.endUnchanged(
          row,
          row.status === "READY"
            ? { status: "CANCELED", message: row.message }
            : { status: "FAILED", message: MESSAGE.failed },
        ),
      );
    }
  }

  /** Null when the queue can't be read. */
  private async restoresWithJob(): Promise<ReadonlySet<string> | null> {
    try {
      return await this.jobs.underWay();
    } catch (error) {
      this.logger.warn(
        `Could not read the jobs of restores: ${(error as Error).message}`,
      );
      return null;
    }
  }

  /** Goes on with other restores when the work for one of them fails. */
  private async orLog(
    { id }: Pick<WorldRestore, "id">,
    work: () => Promise<void>,
  ): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.error(
        `Could not finish what is left of restore ${id}: ${(error as Error).message}`,
      );
    }
  }

  private async move(
    id: string,
    from: WorldRestoreStatus,
    data: Prisma.WorldRestoreUncheckedUpdateManyInput,
  ): Promise<void> {
    const { count } = await this.prisma.worldRestore.updateMany({
      where: { id, status: from },
      data,
    });
    if (!count) {
      throw new ConflictException(
        "This restore has gone on meanwhile. Load the page again.",
      );
    }
  }

  /** Queues a job, or puts the restore in this status when that fails. */
  private async queueOr(
    job: WorldRestoreJob,
    status: "FAILED" | "READY",
  ): Promise<void> {
    try {
      await this.events.emitAsync(WORLD_RESTORE_JOB_EVENT, job);
    } catch (error) {
      const row = await this.prisma.worldRestore.findUnique({
        where: { id: job.restoreId },
      });
      if (row && status === "FAILED") {
        await this.end(row, status, MESSAGE.failed);
      } else if (row) {
        await this.prisma.worldRestore.updateMany({
          where: { id: row.id, status: "APPLYING" },
          data: { status },
        });
      }
      throw error;
    }
  }

  private async rowOf(projectId: string, id: string): Promise<WorldRestore> {
    const row = await this.prisma.worldRestore.findFirst({
      where: { id, projectId },
    });
    if (!row) throw new NotFoundException("Restore not found");
    return row;
  }

  private readyPreview(row: WorldRestore): StoredPreview {
    if (row.status !== "READY" || !row.preview) {
      throw new ConflictException(
        "This restore has gone on meanwhile. Load the page again.",
      );
    }
    return row.preview as unknown as StoredPreview;
  }

  private async view(row: WorldRestore): Promise<WorldRestoreView> {
    const people = await personsOf(this.prisma, row.userId ? [row.userId] : []);
    const stored =
      row.status === "READY" ? (row.preview as StoredPreview | null) : null;
    const { sittings = {}, texts = {} } = row.choices as RestoreChoices;
    return {
      id: row.id,
      status: row.status.toLowerCase() as RestoreStatus,
      at: row.at.toISOString(),
      before: row.before,
      undoes: (await undoneMoments(this.prisma, [row])).get(row.id) ?? null,
      person: (row.userId && people.get(row.userId)) || null,
      startedAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      message: row.message,
      preview: stored && {
        ...shownOf(stored),
        seen: seenOf(row),
        sittings: stored.sittings.map((sitting) => ({
          ...sitting,
          choice: sittings[sitting.id] ?? "after",
        })),
        exposures: stored.exposures.map((exposure) => ({
          ...exposure,
          choice: texts[exposure.key] ?? null,
        })),
        writing: await this.writingNow(row),
      },
    };
  }

  /** Who else changed something in the last minutes. */
  private async writingNow(row: WorldRestore): Promise<HistoryPerson[]> {
    const since = new Date(this.clock.now().getTime() - WRITING_MS);
    const entries = await this.prisma.ledgerEntry.findMany({
      where: {
        projectId: row.projectId,
        OR: [{ createdAt: { gt: since } }, { lastChangedAt: { gt: since } }],
      },
      select: { actorUserId: true, contributorUserIds: true },
    });
    const ids = new Set(
      entries.flatMap(({ actorUserId, contributorUserIds }) =>
        contributorUserIds.length
          ? contributorUserIds
          : actorUserId
            ? [actorUserId]
            : [],
      ),
    );
    if (row.userId) ids.delete(row.userId);
    return [...(await personsOf(this.prisma, [...ids])).values()];
  }
}

const shownOf = (preview: StoredPreview) => omit(preview, "keptTexts");

/**
 * Names what the author was shown: the history, what they were told of, and
 * what they or another admin decided.
 */
function seenOf({ seen, accepted, choices }: WorldRestore): string {
  const decided = createHash("sha256").update(canonical(choices));
  return `${seen}/${accepted.length}/${decided.digest("hex").slice(0, 12)}`;
}

const limitsOf = ({ undoneRestoreId }: WorldRestore) =>
  undoneRestoreId ? UNDO_LIMITS : RESTORE_LIMITS;

/** What to tell the author when trying again at once would only repeat it. */
function stoppedBy(error: unknown): string | null {
  if (isTransactionTimeout(error)) return MESSAGE.tooSlow;
  return isLockTimeout(error) ? MESSAGE.busy : null;
}

function decisionsOf({
  sittings = {},
  texts = {},
}: RestoreChoices): RestoreDecisions {
  const chosen = (choices: Record<string, string>, choice: string) =>
    Object.keys(choices).filter((key) => choices[key] === choice);
  return {
    beforeSittings: chosen(sittings, "before"),
    keepTexts: new Set(chosen(texts, "keep")),
  };
}

function assertChoices<K extends string>(
  choices: Record<string, string>,
  allowed: readonly string[],
  offered: readonly Record<K, unknown>[],
  key: K,
): void {
  const known = new Set(offered.map((each) => each[key]));
  for (const [name, choice] of Object.entries(choices)) {
    if (!known.has(name) || !allowed.includes(choice)) {
      throw new BadRequestException(`Unknown choice for "${name}"`);
    }
  }
}
