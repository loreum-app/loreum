import {
  BadRequestException,
  ConflictException,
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
} from "../audit/world-moments";
import { pauseWorld, resumeWorld } from "../audit/world-pause";
import { EntitlementsService } from "../billing/entitlements.service";
import { Clock } from "../common/clock";
import { PrismaService } from "../prisma/prisma.service";
import { WorldAccessService } from "../world-access/world-access.service";
import type { WorldViewer } from "../world-access/world-viewer";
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
/** What a world can do in a day; undoing a restore isn't counted. */
const DAILY = { previews: 10, restores: 5 };
/** How long changes are refused at most, while or before a restore is made. */
const PAUSE_MS = 5 * MINUTE_MS;
/** Who changed something this recently is shown as writing now. */
const WRITING_MS = 5 * MINUTE_MS;
/** A job that hasn't changed its restore for this long was lost. */
const LOST_MS = 30 * MINUTE_MS;

/** One consistent state of the world, for as long as a large plan takes. */
const PLANNING = {
  isolationLevel: "RepeatableRead",
  maxWait: 10_000,
  timeout: 5 * MINUTE_MS,
} as const;

const OPEN: WorldRestoreStatus[] = ["PLANNING", "READY", "APPLYING"];

const MESSAGE = {
  failed:
    "Something went wrong at Loreum, and it was reported to us. Nothing in the world was changed.",
  gap: "The history doesn't hold everything that this moment needs. Choose a later one. Nothing in the world was changed.",
  changed:
    "The world was changed after this preview was made, so the preview is new. Look through it again. Changes are held back for a few minutes, so you have time to confirm.",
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
  ) {}

  async reach(projectId: string): Promise<RestoreReach> {
    await this.closeStale(projectId);
    const [{ since, limitedBy }, open] = await Promise.all([
      this.auditLedger.restoreReach(projectId),
      this.prisma.worldRestore.findFirst({
        where: { projectId, status: { in: OPEN } },
        select: { id: true },
      }),
    ]);
    return {
      since: since?.toISOString() ?? null,
      limitedBy,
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
    await this.closeStale(project.id);
    const moment = await this.findMoment(project.id, at, beforeEntryId);
    const undoes = beforeEntryId
      ? await this.opensRestore(project.id, beforeEntryId)
      : false;
    if (!undoes) await this.assertWithinDay(project.id, ["previews"]);
    const next = await this.auditLedger.findById(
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
          undoesRestore: undoes,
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
   * Stores what the author decided. Another version of a text that was being
   * written means that a job works out the preview again.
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
    const planAgain = preview.sittings.some(
      ({ id: sitting }) =>
        (choices.sittings![sitting] ?? "after") !==
        (chosen.sittings?.[sitting] ?? "after"),
    );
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
    if (!row.undoesRestore)
      await this.assertWithinDay(project.id, ["restores"]);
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
    const { count } = await this.prisma.worldRestore.updateMany({
      where: { id, status: "PLANNING" },
      data: {
        status: "READY",
        seen: planned.mark,
        preview: {
          ...planned.preview,
          alsoReadable:
            (row.preview as StoredPreview | null)?.alsoReadable ?? [],
        } as unknown as Prisma.InputJsonValue,
      },
    });
    // It was canceled meanwhile.
    if (!count) await this.forget(row.projectId, id);
  }

  /**
   * Restores the world, or changes nothing. A job that runs again after a
   * crash finds the restore done, or starts from the beginning.
   */
  async runApply(id: string): Promise<void> {
    const row = await this.prisma.worldRestore.findUnique({
      where: { id },
      include: { user: { select: { id: true, username: true } } },
    });
    if (row?.status !== "APPLYING") return;
    const { projectId, user } = row;
    if (!user) return this.end(row, "FAILED", MESSAGE.failed);
    // They may have lost their rights since they confirmed.
    await this.worldAccess.resolveById(projectId, { userId: user.id }, "admin");

    // Worked out before the world is paused, which takes much of the time.
    const planned = await this.orFail(row, () =>
      this.withPlan(row, async (_tx, plan, mark) => ({ plan, mark })),
    );
    if (!planned) return;
    await this.pause(projectId);
    let isHeld = false;
    try {
      if (planned.mark !== row.seen) throw new RestoreNeedsConfirming(null);
      await this.auditLedger.restoreWorld({
        projectId,
        restoreId: id,
        actor: auditContextFromUser(user),
        plan: planned.plan,
        mark: planned.mark,
        accepted: new Set(row.accepted),
        finish: (tx) => this.finish(tx, id),
      });
    } catch (error) {
      if (!(error instanceof RestoreNeedsConfirming)) throw error;
      isHeld = true;
      await this.askAgain(row, error.gained);
    } finally {
      if (!isHeld) await resumeWorld(this.prisma, projectId);
    }
  }

  /** Tells the author that a job failed for good. */
  async giveUp({ restoreId }: WorldRestoreJob): Promise<void> {
    const row = await this.prisma.worldRestore.findUnique({
      where: { id: restoreId },
    });
    if (row && (row.status === "PLANNING" || row.status === "APPLYING")) {
      await this.end(row, "FAILED", MESSAGE.failed);
    }
  }

  /** Deletes previews that came to nothing. Restores that were made stay. */
  async sweep(): Promise<number> {
    await this.closeStale();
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
    if (beforeEntryId !== undefined) {
      const entry = await this.prisma.ledgerEntry.count({
        where: { id: beforeEntryId, projectId },
      });
      if (!entry) throw new NotFoundException("Ledger entry not found");
    }
    const moment =
      beforeEntryId !== undefined
        ? await momentBefore(this.prisma, projectId, beforeEntryId, reach)
        : await momentOf(this.prisma, projectId, new Date(at!), reach);
    if (moment) return moment;
    if (beforeEntryId !== undefined || new Date(at!) < reach.since) {
      throw new BadRequestException(
        `This world can be restored to ${reach.since.toISOString()} at the earliest.`,
      );
    }
    throw new BadRequestException("Nothing was changed since then.");
  }

  private async opensRestore(
    projectId: string,
    entryId: string,
  ): Promise<boolean> {
    const opener = await this.prisma.ledgerEntry.count({
      where: { id: entryId, projectId, batch: true, restoreId: { not: null } },
    });
    return opener > 0;
  }

  private async assertWithinDay(
    projectId: string,
    [what]: [keyof typeof DAILY],
  ): Promise<void> {
    const since = new Date(this.clock.now().getTime() - DAY_MS);
    const count = await this.prisma.worldRestore.count({
      where: {
        projectId,
        undoesRestore: false,
        createdAt: { gt: since },
        ...(what === "restores" && { status: "DONE" }),
      },
    });
    if (count >= DAILY[what]) {
      throw new HttpException(
        what === "previews"
          ? `A world can have ${DAILY.previews} previews of a restore a day. Try again tomorrow.`
          : `A world can be restored ${DAILY.restores} times a day. Try again tomorrow.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async withPlan<T>(
    row: WorldRestore,
    use: (tx: Tx, plan: RestorePlan, mark: string) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      const mark = await historyMark(tx, row.projectId);
      // The history can have lost what the moment needs since it was chosen.
      const reach = await reachOf(tx, row.projectId, null);
      if (reach.after > row.afterSequence) throw new HistoryGap(MESSAGE.gap);
      const plan = await planRestore(
        tx,
        row.projectId,
        { after: row.afterSequence },
        decisionsOf(row.choices as RestoreChoices),
        row.undoesRestore ? UNDO_LIMITS : RESTORE_LIMITS,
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
      throw error;
    }
  }

  /** The last step of the restore's transaction. */
  private async finish(tx: Tx, id: string): Promise<void> {
    const { count } = await tx.worldRestore.updateMany({
      where: { id, status: "APPLYING" },
      data: { status: "DONE", preview: Prisma.DbNull, message: null },
    });
    if (!count) throw new Error(`Restore ${id} was ended by something else`);
    await tx.worldRestoreRecord.deleteMany({ where: { restoreId: id } });
  }

  /**
   * Nothing was restored: the author has to look again. The world stays
   * paused for a while, or a busy one could never be restored.
   */
  private async askAgain(
    row: WorldRestore,
    gained: { id: string; name: string }[] | null,
  ): Promise<void> {
    if (!gained) {
      await this.move(row.id, "APPLYING", {
        status: "PLANNING",
        message: MESSAGE.changed,
      });
      await this.queueOr({ name: "plan-restore", restoreId: row.id }, "FAILED");
      return;
    }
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

  private pause(projectId: string): Promise<void> {
    const until = new Date(this.clock.now().getTime() + PAUSE_MS);
    return pauseWorld(this.prisma, projectId, until);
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
    await resumeWorld(this.prisma, projectId);
  }

  /** Ends previews that expired, and restores whose job was lost. */
  private async closeStale(projectId?: string): Promise<void> {
    const now = this.clock.now();
    const stale = await this.prisma.worldRestore.findMany({
      where: {
        projectId,
        OR: [
          { status: "READY", expiresAt: { lt: now } },
          {
            status: { in: ["PLANNING", "APPLYING"] },
            updatedAt: { lt: new Date(now.getTime() - LOST_MS) },
          },
        ],
      },
    });
    for (const row of stale) {
      if (row.status === "READY") await this.cancel(row.projectId, row.id);
      else await this.end(row, "FAILED", MESSAGE.failed);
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
      await this.prisma.worldRestore.updateMany({
        where: { id: job.restoreId, status: { in: ["PLANNING", "APPLYING"] } },
        data: {
          status,
          ...(status === "FAILED" && { message: MESSAGE.failed }),
        },
      });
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
      person: (row.userId && people.get(row.userId)) || null,
      startedAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      message: row.message,
      preview: stored && {
        ...stored,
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

/** Names what the author was shown: the history, and what they were told of. */
function seenOf({ seen, accepted }: WorldRestore): string {
  return `${seen}/${accepted.length}`;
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
