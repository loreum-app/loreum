import { Injectable } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { Plan } from "../../generated/prisma/client";
import { COUNTED } from "../audit/audit-ledger.service";
import type { Tx } from "../audit/record-snapshot";
import { Clock } from "../common/clock";
import { AppConfig } from "../config/app.config";
import type { OutgoingMessage } from "../mail/outbound-mail";
import { PrismaService } from "../prisma/prisma.service";
import { readAccountPlan } from "./account-plan";
import { PLAN_LIMITS } from "./entitlements.service";
import { settleRetention } from "./history-retention";
import { DAY_MS, longDate, NOTICE_DAYS } from "./notice-period";

/** History an account is about to lose, as the account page shows it. */
export interface HistoryCut {
  /** When older history is deleted. */
  deleteAfter: Date;
  /** What the plan keeps from then on. */
  keepsDays: number;
  /** The newest changes each world always keeps. */
  keepsChanges: number;
}

/**
 * Keeps an account's change history as its earlier plan did for NOTICE_DAYS
 * after the plan drops, and after billing first starts, since everyone had
 * Team's history until then. The date is stored in history_retention, which
 * EntitlementsService.limits reads, so the history shows and is pruned by the
 * same rule. The owner is told once there is history that would be deleted.
 * A plan that comes back before the date changes nothing, and one that ends
 * again soon after has only the days that were left (see noticeLeftMs).
 *
 * PlanLimitsService.reconcile calls settle and notify, with its other notices.
 */
@Injectable()
export class HistoryNotices {
  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private clock: Clock,
    private events: EventEmitter2,
  ) {}

  /**
   * Brings the account's date up to date with its plan. Call holding the
   * account's lock. True when the owner now has a date to be told of: call
   * notify after commit.
   */
  async settle(tx: Tx, userId: string, now: Date): Promise<boolean> {
    const { plan } = await readAccountPlan(tx, userId, now);
    const state = await settleRetention(tx, userId, plan, now);
    if (!state?.until) return false;
    if (state.announcedUntil?.getTime() === state.until.getTime()) return false;
    if (!(await losesHistory(tx, userId, plan, state.until))) return false;
    await tx.historyRetention.update({
      where: { userId },
      data: { announcedUntil: state.until },
    });
    return true;
  }

  /** What the account's owner was told they will lose; null when nothing. */
  async upcomingCut(userId: string): Promise<HistoryCut | null> {
    if (!this.config.billing.enabled) return null;
    const now = this.clock.now();
    const row = await this.prisma.historyRetention.findUnique({
      where: { userId },
    });
    if (!row?.until || row.announcedUntil?.getTime() !== row.until.getTime()) {
      return null;
    }
    if (now >= row.until) return null;
    const { plan } = await readAccountPlan(this.prisma, userId, now);
    const { historyRetentionDays, minHistoryEntries } = PLAN_LIMITS[plan];
    return {
      deleteAfter: row.until,
      keepsDays: historyRetentionDays,
      keepsChanges: minHistoryEntries,
    };
  }

  /**
   * Emails the owner about the history they are about to lose, unless that
   * email was tried before.
   */
  async notify(userId: string): Promise<void> {
    const row = await this.prisma.historyRetention.findUnique({
      where: { userId },
      include: { user: { select: { email: true, emailVerified: true } } },
    });
    // As with the other notices, mail goes only to a verified address; the
    // account page shows the date either way.
    if (!row?.until || !row.user.emailVerified) return;
    if (row.announcedUntil?.getTime() !== row.until.getTime()) return;
    const now = this.clock.now();
    const key = `${userId}:history:${row.until.toISOString()}`;
    const tried = await this.prisma.outboundEmail.count({
      where: { kind: "HISTORY_LIMIT_NOTICE", periodKey: key },
    });
    if (tried > 0) return;
    const { plan } = await readAccountPlan(this.prisma, userId, now);
    const { historyRetentionDays, minHistoryEntries } = PLAN_LIMITS[plan];
    const passed = row.until <= now;
    const day = longDate(row.until);
    this.events.emit("email.send", {
      kind: "HISTORY_LIMIT_NOTICE",
      periodKey: key,
      idempotencyKey: key,
      to: [row.user.email],
      subject: passed
        ? "Your Loreum plan keeps less change history"
        : `Older change history will be deleted on ${day}`,
      text: [
        `Your Loreum plan keeps ${historyRetentionDays} days of change history, and always the newest ${minHistoryEntries.toLocaleString("en-US")} changes in each world.`,
        passed
          ? "Older history is deleted now."
          : `Older history will be deleted on ${day}. Until then you can still see it and undo from it.`,
        `Your worlds stay as they are. ${plan === "FREE" ? "A paid plan keeps more history" : "Your plan"}: ${this.config.webUrl}/account#plan`,
      ].join("\n\n"),
    } satisfies OutgoingMessage);
  }

  /**
   * Accounts whose history the hourly check looks at: those with a date, and
   * in the first days of billing the owners of worlds with more history than
   * Free always keeps. Everyone with a plan is checked for its other limits.
   */
  async accountsToCheck(): Promise<string[]> {
    const rows = await this.prisma.historyRetention.findMany({
      where: { OR: [{ until: { not: null } }, { plan: { not: "FREE" } }] },
      select: { userId: true },
    });
    const start = await this.prisma.billingStart.findUnique({
      where: { id: 1 },
    });
    const age = start
      ? this.clock.now().getTime() - start.startedAt.getTime()
      : Infinity;
    if (age >= NOTICE_DAYS * DAY_MS) return rows.map(({ userId }) => userId);
    const worlds = await this.prisma.ledgerEntry.groupBy({
      by: ["projectId"],
      where: COUNTED,
      having: {
        projectId: { _count: { gt: PLAN_LIMITS.FREE.minHistoryEntries } },
      },
    });
    const owners = await this.prisma.project.findMany({
      where: { id: { in: worlds.map(({ projectId }) => projectId) } },
      select: { ownerId: true },
      distinct: ["ownerId"],
    });
    return [
      ...rows.map(({ userId }) => userId),
      ...owners.map(({ ownerId }) => ownerId),
    ];
  }
}

/**
 * Whether one of the account's worlds has history now that `plan` won't keep
 * at `until`, by the rule of AuditLedgerService.retainedFilter.
 */
async function losesHistory(
  tx: Tx,
  ownerId: string,
  plan: Plan,
  until: Date,
): Promise<boolean> {
  const { historyRetentionDays, minHistoryEntries, maxHistoryEntries } =
    PLAN_LIMITS[plan];
  const projects = await tx.project.findMany({
    where: { ownerId },
    select: { id: true },
  });
  const since = new Date(until.getTime() - historyRetentionDays * DAY_MS);
  for (const { id: projectId } of projects) {
    const all = await tx.ledgerEntry.count({
      where: { projectId, ...COUNTED },
    });
    if (all <= minHistoryEntries) continue;
    const inWindow = await tx.ledgerEntry.count({
      where: { projectId, ...COUNTED, createdAt: { gte: since } },
    });
    const keeps = Math.min(
      maxHistoryEntries,
      Math.max(minHistoryEntries, inWindow),
    );
    if (all > keeps) return true;
  }
  return false;
}
