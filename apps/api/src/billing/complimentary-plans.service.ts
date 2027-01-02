import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import type {
  AdminAccount,
  AdminAccountPlan,
  AdminComplimentaryPlan,
  AdminComplimentaryPlanListing,
} from "@loreum/types";
import type { ComplimentaryPlan, Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { Clock } from "../common/clock";
import { PrismaService } from "../prisma/prisma.service";
import {
  activeComplimentaryWhere,
  paysForPlan,
  readAccountPlan,
  resolveAccountPlan,
} from "./account-plan";
import { lockAccount, PlanLimitsService } from "./plan-limits.service";

/** The most seats an admin can give a complimentary Team plan. */
export const MAX_COMPLIMENTARY_SEATS = 1000;
/** The longest private note on a complimentary plan. */
export const MAX_COMPLIMENTARY_NOTE_LENGTH = 500;
const ACCOUNT_MATCHES = 20;
const HISTORY_SHOWN = 50;

export interface ComplimentaryPlanInput {
  plan: "PRO" | "TEAM";
  seats: number;
  endsAt: Date | null;
  note: string | null;
}

/** What the admin record keeps of a complimentary plan. */
type PlanTerms = Pick<ComplimentaryPlan, "plan" | "seats" | "endsAt" | "note">;

const ACCOUNT_SELECT = {
  id: true,
  username: true,
  email: true,
  name: true,
} as const;

/**
 * Complimentary plans: an admin gives an account a plan without payment,
 * with an optional end date, changes it, or ends it early. Each change is
 * recorded in admin_actions. A complimentary plan is separate from the
 * account's Subscription row, so Stripe's webhook, which writes only that
 * row, never changes or removes one.
 *
 * When a plan ends, by an admin or at its end date, the account falls back
 * to its paid plan or to Free, and PlanLimitsService.reconcile starts the
 * over-limit notice if the account now has more worlds than it allows. The
 * end date is applied by endDue(), which the hourly plan-limits job runs;
 * between the end date and that run, readAccountPlan already treats the
 * plan as ended.
 */
@Injectable()
export class ComplimentaryPlansService {
  private readonly logger = new Logger(ComplimentaryPlansService.name);

  constructor(
    private prisma: PrismaService,
    private clock: Clock,
    private planLimits: PlanLimitsService,
  ) {}

  /** Accounts whose username or email contains `query`, ignoring case. */
  async findAccounts(query: string): Promise<AdminAccount[]> {
    const now = this.clock.now();
    const users = await this.prisma.user.findMany({
      where: {
        OR: [
          { username: { contains: query, mode: "insensitive" } },
          { email: { contains: query, mode: "insensitive" } },
        ],
      },
      select: {
        ...ACCOUNT_SELECT,
        subscription: true,
        complimentaryPlans: { where: activeComplimentaryWhere(now) },
      },
      orderBy: { username: "asc" },
      take: ACCOUNT_MATCHES,
    });
    return users.map(({ subscription, complimentaryPlans, ...user }) => {
      const account = resolveAccountPlan(
        subscription,
        complimentaryPlans[0] ?? null,
        now,
      );
      return { ...user, plan: account.plan, planSource: account.source };
    });
  }

  /** One account's plan, its active complimentary plan, and the admin record. */
  async account(userId: string): Promise<AdminAccountPlan> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: ACCOUNT_SELECT,
    });
    if (!user) throw new NotFoundException("Account not found");
    const account = await readAccountPlan(
      this.prisma,
      userId,
      this.clock.now(),
    );
    const complimentary = account.complimentary
      ? await this.prisma.complimentaryPlan.findUniqueOrThrow({
          where: { id: account.complimentary.id },
          include: { grantedBy: { select: { username: true } } },
        })
      : null;
    const history = await this.prisma.adminAction.findMany({
      where: { subjectUserId: userId },
      include: { actor: { select: { username: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: HISTORY_SHOWN,
    });
    const sub = account.subscription;
    return {
      account: { ...user, plan: account.plan, planSource: account.source },
      complimentary: complimentary ? toAdminPlan(complimentary) : null,
      paidSubscription:
        sub && paysForPlan(sub)
          ? {
              plan: sub.plan,
              status: sub.status,
              currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
              cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
            }
          : null,
      history: history.map((record) => ({
        id: record.id,
        action: record.action,
        actor: record.actor?.username ?? null,
        details: record.details as Record<string, unknown>,
        createdAt: record.createdAt.toISOString(),
      })),
    };
  }

  /** Every active complimentary plan, the soonest to end first. */
  async listActive(): Promise<AdminComplimentaryPlanListing[]> {
    const plans = await this.prisma.complimentaryPlan.findMany({
      where: activeComplimentaryWhere(this.clock.now()),
      include: {
        grantedBy: { select: { username: true } },
        user: {
          select: {
            id: true,
            username: true,
            email: true,
            subscription: {
              select: {
                plan: true,
                status: true,
                externalSubscriptionId: true,
              },
            },
          },
        },
      },
      orderBy: [
        { endsAt: { sort: "asc", nulls: "last" } },
        { createdAt: "asc" },
      ],
    });
    return plans.map((plan) => {
      const { subscription, ...account } = plan.user;
      return {
        ...toAdminPlan(plan),
        account,
        alsoPaying: paysForPlan(subscription),
      };
    });
  }

  /**
   * Grants the account a complimentary plan, or changes the one it has.
   * Sending the same terms again changes and records nothing.
   */
  async grant(
    adminId: string,
    userId: string,
    input: ComplimentaryPlanInput,
  ): Promise<AdminAccountPlan> {
    const now = this.clock.now();
    if (input.plan !== "TEAM" && input.seats !== 1) {
      throw new BadRequestException("Only a Team plan has more than one seat.");
    }
    if (input.endsAt && input.endsAt <= now) {
      throw new BadRequestException("Choose an end date in the future.");
    }
    const terms: PlanTerms = {
      plan: input.plan,
      seats: input.seats,
      endsAt: input.endsAt,
      note: input.note,
    };
    await this.prisma.$transaction(async (tx) => {
      await this.lockExistingAccount(tx, userId);
      await this.closeIfPastEnd(tx, userId, now);
      const open = await tx.complimentaryPlan.findFirst({
        where: { userId, endedAt: null },
      });
      if (!open) {
        await tx.complimentaryPlan.create({
          data: { userId, grantedById: adminId, ...terms, createdAt: now },
        });
        await record(tx, now, adminId, userId, "complimentary_plan.granted", {
          ...termsDetails(terms),
        });
        return;
      }
      if (sameTerms(open, terms)) return;
      await tx.complimentaryPlan.update({
        where: { id: open.id },
        data: terms,
      });
      await record(tx, now, adminId, userId, "complimentary_plan.changed", {
        before: termsDetails(open),
        after: termsDetails(terms),
      });
    });
    await this.planLimits.reconcile(userId);
    return this.account(userId);
  }

  /** Ends the account's complimentary plan now. */
  async end(adminId: string, userId: string): Promise<AdminAccountPlan> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await this.lockExistingAccount(tx, userId);
      await this.closeIfPastEnd(tx, userId, now);
      const open = await tx.complimentaryPlan.findFirst({
        where: { userId, endedAt: null },
      });
      if (!open) {
        throw new NotFoundException(
          "This account has no complimentary plan to end.",
        );
      }
      await tx.complimentaryPlan.update({
        where: { id: open.id },
        data: { endedAt: now },
      });
      await record(
        tx,
        now,
        adminId,
        userId,
        "complimentary_plan.ended",
        termsDetails(open),
      );
    });
    await this.planLimits.reconcile(userId);
    return this.account(userId);
  }

  /**
   * Ends every complimentary plan whose end date has passed and applies the
   * account's plan limit. Run hourly by the plan-limits maintenance job,
   * whether or not billing is on. Returns how many plans it ended.
   */
  async endDue(): Promise<number> {
    const now = this.clock.now();
    const due = await this.prisma.complimentaryPlan.findMany({
      where: { endedAt: null, endsAt: { lte: now } },
      select: { userId: true },
    });
    let ended = 0;
    for (const { userId } of due) {
      try {
        const closed = await this.prisma.$transaction(async (tx) => {
          await lockAccount(tx, userId);
          return this.closeIfPastEnd(tx, userId, now);
        });
        if (closed) ended++;
        await this.planLimits.reconcile(userId);
      } catch (error) {
        // One account's failure must not hold back the others; the next
        // run tries it again.
        this.logger.error(
          `Could not end the complimentary plan of account ${userId}: ${(error as Error).message}`,
        );
      }
    }
    return ended;
  }

  /**
   * Closes the account's open plan if its end date has passed, recording
   * that it expired; the scheduled job is the actor. Returns whether it
   * closed one. Call holding the account's lock.
   */
  private async closeIfPastEnd(
    tx: Tx,
    userId: string,
    now: Date,
  ): Promise<boolean> {
    const open = await tx.complimentaryPlan.findFirst({
      where: { userId, endedAt: null, endsAt: { lte: now } },
    });
    if (!open?.endsAt) return false;
    await tx.complimentaryPlan.update({
      where: { id: open.id },
      data: { endedAt: open.endsAt },
    });
    await record(
      tx,
      open.endsAt,
      null,
      userId,
      "complimentary_plan.expired",
      termsDetails(open),
    );
    return true;
  }

  private async lockExistingAccount(tx: Tx, userId: string): Promise<void> {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) throw new NotFoundException("Account not found");
    await lockAccount(tx, userId);
  }
}

async function record(
  tx: Tx,
  at: Date,
  actorId: string | null,
  subjectUserId: string,
  action: string,
  details: Prisma.InputJsonObject,
): Promise<void> {
  await tx.adminAction.create({
    data: { actorId, subjectUserId, action, details, createdAt: at },
  });
}

function termsDetails(terms: PlanTerms): Prisma.InputJsonObject {
  return {
    plan: terms.plan,
    seats: terms.seats,
    endsAt: terms.endsAt?.toISOString() ?? null,
    note: terms.note,
  };
}

function sameTerms(a: PlanTerms, b: PlanTerms): boolean {
  return (
    a.plan === b.plan &&
    a.seats === b.seats &&
    (a.endsAt?.getTime() ?? null) === (b.endsAt?.getTime() ?? null) &&
    a.note === b.note
  );
}

function toAdminPlan(
  plan: ComplimentaryPlan & { grantedBy: { username: string } | null },
): AdminComplimentaryPlan {
  return {
    id: plan.id,
    plan: plan.plan,
    seats: plan.seats,
    endsAt: plan.endsAt?.toISOString() ?? null,
    note: plan.note,
    grantedBy: plan.grantedBy?.username ?? null,
    createdAt: plan.createdAt.toISOString(),
  };
}
