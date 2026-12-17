import type {
  ComplimentaryPlan,
  Plan,
  Prisma,
  Subscription,
} from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";

/** Where the plan an account holds comes from. */
export type PlanSource = "complimentary" | "paid" | "free";

/**
 * The plan an account holds and why: a complimentary plan an admin gave it,
 * a paid Stripe subscription, or neither (Free). Both can exist at once,
 * when an admin comps an account that also pays.
 */
export interface AccountPlan {
  plan: Plan;
  /** Seats of the plan that applies; more than 1 only on TEAM. */
  seats: number;
  source: PlanSource;
  /** The active complimentary plan, whether or not it is the one that applies. */
  complimentary: ComplimentaryPlan | null;
  /** The account's Subscription row, which may be on Free or canceled. */
  subscription: Subscription | null;
}

const PLAN_RANK: Record<Plan, number> = { FREE: 0, PRO: 1, TEAM: 2 };

/** Rows of complimentary plans active at `now`. */
export function activeComplimentaryWhere(
  now: Date,
): Prisma.ComplimentaryPlanWhereInput {
  return { endedAt: null, OR: [{ endsAt: null }, { endsAt: { gt: now } }] };
}

/** The plan a subscription row pays for: none once it is canceled. */
export function grantedPlan(
  subscription: Pick<Subscription, "plan" | "status">,
): Plan {
  return subscription.status === "CANCELED" ? "FREE" : subscription.plan;
}

/** Whether the row is a live Stripe subscription to a paid plan. */
export function paysForPlan(
  subscription: Pick<
    Subscription,
    "plan" | "status" | "externalSubscriptionId"
  > | null,
): boolean {
  return (
    subscription !== null &&
    subscription.externalSubscriptionId !== null &&
    grantedPlan(subscription) !== "FREE"
  );
}

/**
 * Decides which plan applies. An active complimentary plan applies unless
 * the account pays for a higher one, so a comp never lowers what a paying
 * account gets. When both are the same plan the comp applies, and the
 * account keeps paying until someone cancels the subscription in Stripe;
 * the admin page warns about that.
 */
export function resolveAccountPlan(
  subscription: Subscription | null,
  complimentary: ComplimentaryPlan | null,
): AccountPlan {
  const paid = subscription ? grantedPlan(subscription) : "FREE";
  if (complimentary && PLAN_RANK[complimentary.plan] >= PLAN_RANK[paid]) {
    return {
      plan: complimentary.plan,
      seats: complimentary.plan === "TEAM" ? complimentary.seats : 1,
      source: "complimentary",
      complimentary,
      subscription,
    };
  }
  return {
    plan: paid,
    seats: paid === "TEAM" ? Math.max(1, subscription?.seats ?? 1) : 1,
    source: paid === "FREE" ? "free" : "paid",
    complimentary,
    subscription,
  };
}

/**
 * Reads the account's plan as it is at `now`. The two reads run one after
 * the other because `db` may be a transaction, which has one connection.
 */
export async function readAccountPlan(
  db: Tx,
  userId: string,
  now: Date,
): Promise<AccountPlan> {
  const subscription = await db.subscription.findUnique({ where: { userId } });
  const complimentary = await db.complimentaryPlan.findFirst({
    where: { userId, ...activeComplimentaryWhere(now) },
  });
  return resolveAccountPlan(subscription, complimentary);
}
