import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { Plan, Subscription } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { Clock } from "../common/clock";
import { isReleasedEmail } from "../auth/released-email";
import { AppConfig } from "../config/app.config";
import type { OutgoingMessage } from "../mail/outbound-mail";
import { PrismaService } from "../prisma/prisma.service";
import { PLAN_LIMITS } from "./entitlements.service";

/** Days between the over-limit notice and the extra worlds becoming read-only. */
export const OVER_LIMIT_NOTICE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** An account with more worlds than its plan allows, as the account page shows it. */
export interface OverLimitNotice {
  since: Date;
  /** When the worlds past the limit become (or became) read-only. */
  readOnlyAfter: Date;
  /** How many worlds created after billing started the plan allows. */
  maxProjects: number;
  /** The world the owner chose to keep editing, if any. */
  keptProjectId: string | null;
  /** The worlds the limit applies to, most recently changed first. */
  worlds: { id: string; name: string; slug: string; readOnly: boolean }[];
}

/**
 * Applies a plan's world limit to an account that has more worlds than the
 * plan allows, which happens when a paid plan ends. Grandfathered worlds,
 * created while billing was off, never count and are never touched.
 *
 * The account is told (by email and on its account page) and has
 * OVER_LIMIT_NOTICE_DAYS to choose which world stays editable; after that
 * the other worlds are made read-only, or the most recently changed one is
 * kept when the owner has not chosen. Nothing is deleted. Once the account
 * is within its limit again, by upgrading or deleting worlds, the notice
 * ends and every world is editable.
 *
 * reconcile() is the one place these transitions happen. The webhook calls
 * it when a subscription changes, ProjectsService when a world is deleted,
 * and the hourly plan-limits job for every account that may be past its
 * deadline, so the read-only switch never depends on a request arriving.
 * Inert while billing is off.
 */
@Injectable()
export class PlanLimitsService {
  private readonly logger = new Logger(PlanLimitsService.name);

  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private clock: Clock,
    private events: EventEmitter2,
  ) {}

  /** Brings one account's notice and read-only worlds up to date. */
  async reconcile(userId: string): Promise<void> {
    if (!this.config.billing.enabled) return;
    const now = this.clock.now();
    const opened = await this.prisma.$transaction((tx) =>
      this.settle(tx, userId, now),
    );
    if (opened) await this.sendNotice(userId, opened);
  }

  /**
   * Reconciles every account that may be over its limit: those on a plan
   * with a world limit and those with an open notice. Run hourly by the
   * plan-limits maintenance job. Returns how many accounts it checked.
   */
  async reconcileAll(): Promise<number> {
    if (!this.config.billing.enabled) return 0;
    const accounts = await this.prisma.subscription.findMany({
      where: {
        OR: [
          { overLimitSince: { not: null } },
          { status: "CANCELED" },
          { plan: { in: plansWithWorldLimit() } },
        ],
      },
      select: { userId: true },
    });
    for (const { userId } of accounts) {
      try {
        await this.reconcile(userId);
      } catch (error) {
        // One account's failure must not hold back the others; the next
        // run tries it again.
        this.logger.error(
          `Could not apply the plan limit to account ${userId}: ${(error as Error).message}`,
        );
      }
    }
    return accounts.length;
  }

  /**
   * Chooses the world that stays editable while the account is over its
   * limit. After the deadline the choice applies at once, so the owner can
   * move their one editable world.
   */
  async keepWorld(userId: string, projectId: string): Promise<void> {
    if (!this.config.billing.enabled) {
      throw new NotFoundException("Billing is not enabled.");
    }
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await lockAccount(tx, userId);
      const subscription = await tx.subscription.findUnique({
        where: { userId },
        select: { overLimitSince: true },
      });
      if (!subscription?.overLimitSince) {
        throw new ConflictException(
          "Your plan covers all your worlds, so there is no world to choose.",
        );
      }
      const project = await tx.project.findFirst({
        where: { id: projectId, ownerId: userId },
        select: { grandfathered: true },
      });
      if (!project) throw new NotFoundException("Project not found");
      if (project.grandfathered) {
        throw new BadRequestException(
          "This world was created before billing started and stays editable on every plan; choose one of your other worlds.",
        );
      }
      await tx.subscription.update({
        where: { userId },
        data: { keptProjectId: projectId },
      });
      await this.settle(tx, userId, now);
    });
  }

  /** The account's open notice, or null when it is within its limit. */
  async notice(userId: string): Promise<OverLimitNotice | null> {
    if (!this.config.billing.enabled) return null;
    const subscription = await this.prisma.subscription.findUnique({
      where: { userId },
    });
    if (!subscription?.overLimitSince || !subscription.readOnlyAfter) {
      return null;
    }
    const worlds = await this.prisma.project.findMany({
      where: { ownerId: userId, grandfathered: false },
      select: { id: true, name: true, slug: true, readOnlySince: true },
      orderBy: { updatedAt: "desc" },
    });
    return {
      since: subscription.overLimitSince,
      readOnlyAfter: subscription.readOnlyAfter,
      maxProjects: worldLimit(subscription) ?? worlds.length,
      keptProjectId: subscription.keptProjectId,
      worlds: worlds.map(({ readOnlySince, ...world }) => ({
        ...world,
        readOnly: readOnlySince !== null,
      })),
    };
  }

  /**
   * One account's transition at `now`, in the caller's transaction. Returns
   * the notice when this call opened it, so the caller can email the owner
   * after commit.
   */
  private async settle(
    tx: Tx,
    userId: string,
    now: Date,
  ): Promise<OpenedNotice | null> {
    await lockAccount(tx, userId);
    const subscription = await tx.subscription.findUnique({
      where: { userId },
    });
    // No subscription row means an account that never started a checkout:
    // it has been on Free since billing started, and creating a world checks
    // the limit, so it cannot be over it.
    if (!subscription) return null;
    const limit = worldLimit(subscription);
    const worlds = await tx.project.findMany({
      where: { ownerId: userId, grandfathered: false },
      select: { id: true },
      // The default kept world, when the owner has not chosen, is the one
      // changed most recently.
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    });

    if (limit === null || worlds.length <= limit) {
      if (
        subscription.overLimitSince !== null ||
        subscription.keptProjectId !== null
      ) {
        await tx.subscription.update({
          where: { userId },
          data: {
            overLimitSince: null,
            readOnlyAfter: null,
            keptProjectId: null,
          },
        });
      }
      await tx.project.updateMany({
        where: { ownerId: userId, readOnlySince: { not: null } },
        data: { readOnlySince: null },
      });
      return null;
    }

    if (subscription.overLimitSince === null) {
      const readOnlyAfter = new Date(
        now.getTime() + OVER_LIMIT_NOTICE_DAYS * DAY_MS,
      );
      await tx.subscription.update({
        where: { userId },
        data: { overLimitSince: now, readOnlyAfter },
      });
      return { since: now, readOnlyAfter, worlds: worlds.length, limit };
    }

    if (
      subscription.readOnlyAfter !== null &&
      now >= subscription.readOnlyAfter
    ) {
      const chosen = worlds.find(
        (world) => world.id === subscription.keptProjectId,
      );
      const kept = [
        ...(chosen ? [chosen.id] : []),
        ...worlds.map((world) => world.id).filter((id) => id !== chosen?.id),
      ].slice(0, limit);
      if (subscription.keptProjectId !== kept[0]) {
        await tx.subscription.update({
          where: { userId },
          data: { keptProjectId: kept[0] },
        });
      }
      await tx.project.updateMany({
        where: {
          ownerId: userId,
          grandfathered: false,
          id: { notIn: kept },
          readOnlySince: null,
        },
        data: { readOnlySince: now },
      });
      await tx.project.updateMany({
        where: { id: { in: kept }, readOnlySince: { not: null } },
        data: { readOnlySince: null },
      });
    }
    return null;
  }

  private async sendNotice(userId: string, notice: OpenedNotice) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    // An account moved off an address it never proved has no mailbox; the
    // account page still shows the notice.
    if (!user || isReleasedEmail(user.email)) return;
    const worlds = (count: number) =>
      count === 1 ? "1 world" : `${count} worlds`;
    const deadline = notice.readOnlyAfter.toLocaleDateString("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    });
    this.events.emit("email.send", {
      kind: "PLAN_LIMIT_NOTICE",
      // One notice email per notice, however often it is reconciled.
      periodKey: `${userId}:${notice.since.toISOString()}`,
      to: [user.email],
      subject: "Choose the Loreum world you keep editing",
      text: [
        `Your Loreum plan now includes ${worlds(notice.limit)}, and you have ${worlds(notice.worlds)} created since billing started. Worlds you made before then are not affected.`,
        `Choose the world you want to keep editing by ${deadline}: ${this.config.webUrl}/account#plan`,
        "After that date your other worlds become read-only. Nothing is deleted: you can still open and export every world, and upgrading to Pro makes them all editable again.",
      ].join("\n\n"),
    } satisfies OutgoingMessage);
  }
}

interface OpenedNotice {
  since: Date;
  readOnlyAfter: Date;
  worlds: number;
  limit: number;
}

/** Serializes billing changes to one account: webhooks, notices, and checkout. */
export async function lockAccount(tx: Tx, userId: string): Promise<void> {
  const key = `billing-account:${userId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

/** The plan a subscription row grants: none once it is canceled. */
export function grantedPlan(
  subscription: Pick<Subscription, "plan" | "status">,
): Plan {
  return subscription.status === "CANCELED" ? "FREE" : subscription.plan;
}

function worldLimit(subscription: Pick<Subscription, "plan" | "status">) {
  return PLAN_LIMITS[grantedPlan(subscription)].maxProjects;
}

function plansWithWorldLimit(): Plan[] {
  return (Object.keys(PLAN_LIMITS) as Plan[]).filter(
    (plan) => PLAN_LIMITS[plan].maxProjects !== null,
  );
}
