import { randomUUID } from "node:crypto";
import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import type { Job, Queue } from "bullmq";
import type { Prisma } from "../../generated/prisma/client";
import { commentsReadableBy } from "../comments/comments.service";
import { Clock } from "../common/clock";
import { AppConfig } from "../config/app.config";
import { OutboundMail, type OutgoingMessage } from "../mail/outbound-mail";
import { isAuthorRole } from "../members/member-abilities";
import { PrismaService } from "../prisma/prisma.service";
import { SITTING_MAX_MS } from "../audit/sittings";
import {
  readableRecords,
  recordKey,
  type RecordRef,
} from "../world-access/readable-records";
import { recordsStillRevealed } from "../world-access/reveals";
import { WorldAccessService } from "../world-access/world-access.service";
import { WorldVisits } from "../world-access/world-visits";
import type { WorldViewer } from "../world-access/world-viewer";
import { type DigestCounts, digestEmail, isEmptyDigest } from "./digest-email";
import { levelInEffect } from "./notification-settings.service";
import { READER_CHANGE_MODELS, readerSeesChange } from "./reader-changes";
import { unsubscribeToken } from "./unsubscribe-token";
import {
  RECORD_REVEALED_TYPE,
  type WorldRecordRevealed,
} from "./world-activity";

const MINUTE = 60_000;

/** Activity in a world is gathered for this long before anyone is emailed. */
export const GATHER_MS = 5 * MINUTE;
/**
 * How long after it happened activity is counted. Longer than the longest
 * transaction, whose history entries carry times from before it commits,
 * and than the time a visit takes to be saved (VISIT_FLUSH_MS).
 */
export const SETTLE_MS = 3 * MINUTE;
/**
 * The least time between two emails to one person about one world: an hour,
 * and a minute for the time between claiming and the SMTP server's answer.
 */
export const EMAIL_GAP_MS = 61 * MINUTE;
/** Between tries of an email the server refused; each try is a claim. */
const RETRY_DELAY_MS = EMAIL_GAP_MS + MINUTE;
const TRIES = 4;
/** The most comments, or changes for a player, read for one digest. */
const READ_MAX = 500;
/** Reveals nobody was emailed about are forgotten after this. */
const REVEAL_RETENTION_MS = 30 * 24 * 60 * MINUTE;

/** The job that looks for people to email about a world. */
export interface WorldDigestsJob {
  projectId: string;
  /** Counts activity after this for someone never emailed and never seen. */
  since: string;
}

/** What a queued email about a world is about; its text is written when it is sent. */
export interface DigestRequest {
  userId: string;
  projectId: string;
  /** Activity after this is counted, unless they opened the world later. */
  since: string;
  /**
   * The values of lastEmailedAt this job may replace: the one it was queued
   * on, and those it set itself. Any other means another job has emailed
   * the person since.
   */
  replaces: (string | null)[];
}

/** The data of a send-email job for a WORLD_DIGEST. */
export type DigestMessage = OutgoingMessage & { digest: DigestRequest };

/**
 * Emails people what is new in their worlds.
 *
 * Activity (world.activity, world.record-revealed) queues one world-digests
 * job per world for the end of the current GATHER_MS. The job works out,
 * from the database, what each person hasn't seen, and queues a send-email
 * job for those with something. That job works it out again before it
 * sends, on every try, so nothing the person can no longer see is counted.
 *
 * At most one email per person and world goes out in an hour because every
 * try first claims the hour in Postgres: one UPDATE moves
 * notification_settings.lastEmailedAt to now only if it is over an hour
 * old, and only the process whose UPDATE changed the row sends. The claim
 * is kept when sending fails, since a server whose answer was lost may have
 * delivered the email, so the next try waits for the next hour. Nothing
 * about the limit is kept in Redis: losing Redis can delay or drop an
 * email, never repeat one.
 */
@Injectable()
export class WorldDigests {
  private readonly logger = new Logger(WorldDigests.name);

  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private clock: Clock,
    private worldAccess: WorldAccessService,
    private visits: WorldVisits,
    private mail: OutboundMail,
    @InjectQueue("notifications") private queue: Queue,
  ) {}

  /** Whether this server emails people about worlds at all. */
  get enabled(): boolean {
    return (
      this.config.collaboration.enabled && this.config.mail.userEmailEnabled
    );
  }

  /** Looks for people to email about the world once activity has gathered. */
  async worldChanged(projectId: string): Promise<void> {
    if (this.enabled) await this.queueLook(projectId, this.clock.now());
  }

  /** Keeps a reveal for each recipient until they are emailed about it. */
  async recordRevealed(reveal: WorldRecordRevealed): Promise<void> {
    if (!this.enabled || reveal.revealedIds.length === 0) return;
    const recipients = [...new Set(reveal.recipientUserIds)].filter(
      (userId) => userId !== reveal.actorUserId,
    );
    if (recipients.length === 0) return;
    await this.prisma.notification.createMany({
      data: recipients.map((userId) => ({
        userId,
        type: RECORD_REVEALED_TYPE,
        title: "Shared with you",
        message: "",
        data: {
          projectId: reveal.projectId,
          recordIds: reveal.recordIds,
          revealedIds: reveal.revealedIds,
        },
        createdAt: this.clock.now(),
      })),
    });
    await this.worldChanged(reveal.projectId);
  }

  /**
   * One look per world and GATHER_MS, whichever process queues it: a job
   * with the same id is added once. The look runs after its stretch of time
   * has ended, so nothing can join a job that already ran.
   */
  private async queueLook(projectId: string, about: Date): Promise<void> {
    const stretch = Math.floor(about.getTime() / GATHER_MS);
    const ends = (stretch + 1) * GATHER_MS;
    const job: WorldDigestsJob = {
      projectId,
      since: new Date(stretch * GATHER_MS - SETTLE_MS).toISOString(),
    };
    await this.queue.add("world-digests", job, {
      jobId: `world-digests-${projectId}-${stretch}`,
      delay: Math.max(0, ends + SETTLE_MS - this.clock.now().getTime()),
      removeOnComplete: true,
    });
  }

  /** Queues an email for everyone in the world who has something new. */
  async look({ projectId, since }: WorldDigestsJob): Promise<void> {
    if (!this.enabled) return;
    const now = this.clock.now();
    await this.prisma.notification.deleteMany({
      where: {
        type: RECORD_REVEALED_TYPE,
        createdAt: { lt: new Date(now.getTime() - REVEAL_RETENTION_MS) },
      },
    });
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        ownerId: true,
        members: {
          where: { status: { not: "REMOVED" } },
          select: { userId: true, createdAt: true },
        },
        notificationSettings: true,
        visits: true,
      },
    });
    if (!project) return;
    const settings = new Map(
      project.notificationSettings.map((row) => [row.userId, row]),
    );
    const visits = new Map(
      project.visits.map((row) => [row.userId, row.openedAt]),
    );
    const people = [
      { userId: project.ownerId, createdAt: null },
      ...project.members,
    ];
    let dueLater: Date | null = null;
    const failures: unknown[] = [];
    for (const { userId, createdAt } of people) {
      try {
        const setting = settings.get(userId);
        if (setting?.level === "NONE") continue;
        const lastEmailedAt = setting?.lastEmailedAt ?? null;
        const known = [
          lastEmailedAt && new Date(lastEmailedAt.getTime() - SETTLE_MS),
          visits.get(userId),
        ].filter((time): time is Date => !!time);
        const from = latest(
          ...(known.length ? known : [new Date(since)]),
          createdAt,
        );
        if (!(await this.newFor(userId, projectId, from, now))) continue;
        const dueAt = lastEmailedAt
          ? lastEmailedAt.getTime() + EMAIL_GAP_MS
          : 0;
        if (dueAt > now.getTime()) {
          if (!dueLater || dueAt < dueLater.getTime()) {
            dueLater = new Date(dueAt);
          }
          continue;
        }
        await this.queueEmail({
          userId,
          projectId,
          since: from.toISOString(),
          replaces: [lastEmailedAt?.toISOString() ?? null],
        });
      } catch (error) {
        // The others are still emailed; the job's retry comes back for this.
        failures.push(error);
      }
    }
    if (dueLater) await this.queueLook(projectId, dueLater);
    if (failures.length > 0) throw failures[0];
  }

  /**
   * One outstanding email per person and world: while a job with this id
   * waits or retries, adding it again does nothing, and the waiting job
   * counts the newer activity too. The message has no recipient or text, so
   * a release that doesn't know this kind refuses to send it.
   */
  private async queueEmail(digest: DigestRequest): Promise<void> {
    const message: DigestMessage = {
      kind: "WORLD_DIGEST",
      periodKey: null,
      to: [],
      subject: "",
      text: "",
      digest,
    };
    await this.queue.add("send-email", message, {
      jobId: `world-digest-${digest.userId}-${digest.projectId}`,
      attempts: TRIES,
      backoff: { type: "fixed", delay: RETRY_DELAY_MS },
      removeOnComplete: true,
      // A kept failed job would hold the id and block the next email;
      // outbound_emails and the log record the failure.
      removeOnFail: true,
    });
  }

  /**
   * One try of a queued email. Sends nothing when there is no longer
   * anything to say, or when another job has emailed the person since.
   * Throws when the try should be repeated.
   */
  async send(job: Pick<Job<DigestMessage>, "data" | "updateData">) {
    if (!this.enabled) return;
    const { digest } = job.data;
    const { userId, projectId } = digest;
    const now = this.clock.now();
    // So that someone who has the world open right now is not emailed.
    await this.visits.flush();
    const visit = await this.prisma.worldVisit.findUnique({
      where: { userId_projectId: { userId, projectId } },
      select: { openedAt: true },
    });
    const found = await this.newFor(
      userId,
      projectId,
      latest(new Date(digest.since), visit?.openedAt),
      now,
    );
    if (!found) return;

    // Saved before the claim, so a run after a crash in between still knows
    // the claim as its own.
    const replaces = [...digest.replaces, now.toISOString()];
    await job.updateData({ ...job.data, digest: { ...digest, replaces } });
    if (!(await this.claim(userId, projectId, now, digest.replaces))) {
      const current = await this.prisma.notificationSetting.findUnique({
        where: { userId_projectId: { userId, projectId } },
        select: { level: true, lastEmailedAt: true },
      });
      const last = current?.lastEmailedAt?.toISOString() ?? null;
      if (current?.level === "NONE" || !digest.replaces.includes(last)) return;
      throw new Error("already tried to email this person within the hour");
    }

    const token = encodeURIComponent(
      unsubscribeToken(this.config.jwt.secret, userId, projectId),
    );
    const { webUrl, publicUrl } = this.config;
    const outcome = await this.mail.send({
      ...digestEmail({
        to: found.email,
        worldName: found.viewer.project.name,
        counts: found.counts,
        worldUrl: `${webUrl}/projects/${encodeURIComponent(found.viewer.project.slug)}`,
        settingsUrl: `${webUrl}/account#email-notifications`,
        unsubscribeUrl: `${webUrl}/unsubscribe/${token}`,
        oneClickUnsubscribeUrl: `${publicUrl}/v1/unsubscribe/${token}`,
      }),
      idempotencyKey: randomUUID(),
    });
    if (outcome.status === "FAILED") throw new Error(outcome.error);
  }

  /**
   * Takes the hour's one email for this person and world, or returns false.
   * A single conditional UPDATE, so of any number of processes one gets it.
   */
  private async claim(
    userId: string,
    projectId: string,
    now: Date,
    replaces: (string | null)[],
  ): Promise<boolean> {
    await this.prisma.notificationSetting.createMany({
      data: [{ userId, projectId }],
      skipDuplicates: true,
    });
    const hourAgo = new Date(now.getTime() - EMAIL_GAP_MS);
    const { count } = await this.prisma.notificationSetting.updateMany({
      where: {
        userId,
        projectId,
        AND: [
          { OR: [{ level: null }, { level: { not: "NONE" } }] },
          {
            OR: [{ lastEmailedAt: null }, { lastEmailedAt: { lte: hourAgo } }],
          },
          {
            OR: replaces.map((time) => ({
              lastEmailedAt: time === null ? null : new Date(time),
            })),
          },
        ],
      },
      data: { lastEmailedAt: now },
    });
    return count === 1;
  }

  /**
   * What happened in the world after `since` that this person may be told
   * of, as they may see the world now; null when that is nothing, they are
   * no longer in it, they turned the emails off, or their address isn't
   * verified. Never counts what they did themselves.
   */
  private async newFor(
    userId: string,
    projectId: string,
    since: Date,
    now: Date,
  ): Promise<{
    email: string;
    viewer: WorldViewer;
    counts: DigestCounts;
  } | null> {
    const during = { gt: since, lte: new Date(now.getTime() - SETTLE_MS) };
    const [user, setting, viewer] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { email: true, emailVerified: true },
      }),
      this.prisma.notificationSetting.findUnique({
        where: { userId_projectId: { userId, projectId } },
        select: { level: true },
      }),
      this.viewerOf(userId, projectId),
    ]);
    if (!user?.emailVerified || !viewer) return null;
    const level = levelInEffect(setting?.level, viewer.role);
    if (level === "NONE") return null;

    const comments = await this.newComments(viewer, during, level === "ALL");
    const changes =
      level === "ALL"
        ? await this.newChanges(viewer, during)
        : { changes: 0, changedBy: 0 };
    const revealed = await this.newlyRevealed(viewer, during);
    const counts = { ...comments, ...changes, revealed };
    return isEmptyDigest(counts) ? null : { email: user.email, viewer, counts };
  }

  /** The person's view of the world, or null when they aren't in it. */
  private async viewerOf(
    userId: string,
    projectId: string,
  ): Promise<WorldViewer | null> {
    try {
      return await this.worldAccess.resolveById(projectId, { userId }, "read");
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ForbiddenException
      ) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Replies in the threads the person wrote in, from their first comment
   * there on, and for someone who writes in the world and wants everything,
   * the other comments, each only when they can read both it and its record.
   * Comments the person deleted don't make a thread theirs.
   */
  private async newComments(
    viewer: WorldViewer,
    during: Prisma.DateTimeFilter,
    everything: boolean,
  ): Promise<{ replies: number; comments: number }> {
    const me = viewer.principal.userId;
    const all = everything && isAuthorRole(viewer);
    const mine = { authorUserId: me, deletedAt: null };
    const rows = await this.prisma.comment.findMany({
      where: {
        projectId: viewer.project.id,
        createdAt: during,
        deletedAt: null,
        AND: [
          commentsReadableBy(viewer),
          // A deleted account's comments have no writer.
          { OR: [{ authorUserId: null }, { authorUserId: { not: me } }] },
          ...(all
            ? []
            : [{ parent: { OR: [mine, { replies: { some: mine } }] } }]),
        ],
      },
      select: {
        targetModel: true,
        targetId: true,
        createdAt: true,
        parent: {
          select: {
            authorUserId: true,
            createdAt: true,
            deletedAt: true,
            replies: {
              where: mine,
              select: { createdAt: true },
              orderBy: { createdAt: "asc" },
              take: 1,
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: READ_MAX,
    });
    const refOf = (row: (typeof rows)[number]) =>
      ({ model: row.targetModel, id: row.targetId }) as RecordRef;
    const readable = await readableRecords(
      this.prisma,
      viewer,
      rows.map(refOf),
    );
    const seen = rows.filter((row) => readable.has(recordKey(refOf(row))));
    const answersMe = ({ parent, createdAt }: (typeof rows)[number]) => {
      if (!parent) return false;
      const startedByMe = parent.authorUserId === me && !parent.deletedAt;
      const myFirst = startedByMe ? parent : parent.replies[0];
      return !!myFirst && myFirst.createdAt < createdAt;
    };
    const replies = seen.filter(answersMe).length;
    return { replies, comments: all ? seen.length - replies : 0 };
  }

  /** Records shared with the person, in whole or part, that they still see so. */
  private async newlyRevealed(
    viewer: WorldViewer,
    during: Prisma.DateTimeFilter,
  ): Promise<number> {
    const rows = await this.prisma.notification.findMany({
      where: {
        userId: viewer.principal.userId,
        type: RECORD_REVEALED_TYPE,
        createdAt: during,
        data: { path: ["projectId"], equals: viewer.project.id },
      },
      select: { data: true },
    });
    if (rows.length === 0) return 0;
    const revealed = rows.flatMap(({ data }) => {
      const { recordIds, revealedIds } = data as {
        recordIds?: string[];
        revealedIds?: string[];
      };
      // A row kept before revealedIds were names only the records.
      return revealedIds ?? recordIds ?? [];
    });
    const records = await recordsStillRevealed(
      this.prisma,
      await viewer.visibility(),
      revealed,
    );
    return records.size;
  }

  /**
   * Changes other people made. An entry that automatic saves extended counts
   * once, when its last save was made, for everyone but a person who wrote it
   * alone; who saved it when isn't kept, so all its other writers count. An
   * author reads the whole history, so every operation counts. A player or
   * reader has no history of others' changes, so only those to what they can
   * read count (see readerSeesChange).
   */
  private async newChanges(
    viewer: WorldViewer,
    during: { gt: Date; lte: Date },
  ): Promise<{ changes: number; changedBy: number }> {
    const me = viewer.principal.userId;
    const projectId = viewer.project.id;
    // The earliest an entry changed after during.gt can have been made, which
    // lets both queries use the index on createdAt.
    const madeAfter = new Date(during.gt.getTime() - SITTING_MAX_MS);
    if (isAuthorRole(viewer)) {
      const [row] = await this.prisma.$queryRaw<
        { changes: number; changedBy: number }[]
      >`
        SELECT COUNT(DISTINCT COALESCE(l."operationId", l."id"))::int AS "changes",
          COUNT(DISTINCT writer."userId")::int AS "changedBy"
        FROM "ledger_entries" l
        CROSS JOIN LATERAL unnest(
          CASE WHEN cardinality(l."contributorUserIds") > 0
            THEN l."contributorUserIds" ELSE ARRAY[l."actorUserId"] END
        ) AS writer("userId")
        WHERE l."projectId" = ${projectId}
          AND l."createdAt" > ${madeAfter} AND l."createdAt" <= ${during.lte}
          AND COALESCE(l."lastChangedAt", l."createdAt") > ${during.gt}
          AND COALESCE(l."lastChangedAt", l."createdAt") <= ${during.lte}
          AND writer."userId" <> ${me}`;
      return row!;
    }
    const entries = await this.prisma.ledgerEntry.findMany({
      where: {
        projectId,
        targetModel: { in: READER_CHANGE_MODELS },
        OR: [
          {
            createdAt: during,
            lastChangedAt: null,
            // Also leaves out entries without a person.
            actorUserId: { not: me },
          },
          {
            createdAt: { gt: madeAfter, lte: during.lte },
            lastChangedAt: during,
            // Each writer is listed once, so this is someone who wrote alone.
            NOT: { contributorUserIds: { equals: [me] } },
          },
        ],
      },
      select: {
        id: true,
        operationId: true,
        actorUserId: true,
        contributorUserIds: true,
        targetModel: true,
        targetId: true,
        beforeData: true,
        afterData: true,
      },
      orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
      take: READ_MAX,
    });
    const refOf = (entry: (typeof entries)[number]) =>
      ({ model: entry.targetModel, id: entry.targetId }) as RecordRef;
    const [readable, visibility] = await Promise.all([
      readableRecords(this.prisma, viewer, entries.map(refOf)),
      viewer.visibility(),
    ]);
    const seen = entries.filter(
      (entry) =>
        readable.has(recordKey(refOf(entry))) &&
        readerSeesChange(visibility, entry),
    );
    return {
      changes: new Set(seen.map((entry) => entry.operationId ?? entry.id)).size,
      changedBy: new Set(
        seen
          .flatMap(({ actorUserId, contributorUserIds }) =>
            contributorUserIds.length ? contributorUserIds : [actorUserId],
          )
          .filter((userId) => userId !== me),
      ).size,
    };
  }
}

function latest(...times: (Date | null | undefined)[]): Date {
  return new Date(Math.max(...times.map((time) => time?.getTime() ?? 0)));
}
