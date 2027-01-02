import type {
  ComplimentaryPlan,
  Plan,
  Prisma,
  Subscription,
} from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { DAY_MS } from "./notice-period";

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

export const PLAN_RANK: Record<Plan, number> = { FREE: 0, PRO: 1, TEAM: 2 };

export function higherPlan(a: Plan, b: Plan): Plan {
  return PLAN_RANK[a] >= PLAN_RANK[b] ? a : b;
}

/**
 * Days after a renewal fails that its plan goes on at the latest. Stripe
 * retries the payment for two months at most, as its settings say, and then
 * ends the subscription; this ends the plan even if those settings don't.
 */
export const PAST_DUE_DAYS = 65;

/** The newest `pastDueSince` whose plan has ended at `now`. */
export function pastDueCutoff(now: Date): Date {
  return new Date(now.getTime() - PAST_DUE_DAYS * DAY_MS);
}

/** Rows of complimentary plans active at `now`. */
export function activeComplimentaryWhere(
  now: Date,
): Prisma.ComplimentaryPlanWhereInput {
  return { endedAt: null, OR: [{ endsAt: null }, { endsAt: { gt: now } }] };
}

/**
 * The plan a subscription row gives at `now`: none once it is canceled, or
 * has been past due for PAST_DUE_DAYS.
 */
export function grantedPlan(
  subscription: Pick<Subscription, "plan" | "status" | "pastDueSince">,
  now: Date,
): Plan {
  const { plan, status, pastDueSince } = subscription;
  if (status === "CANCELED") return "FREE";
  const lapsed =
    status === "PAST_DUE" &&
    pastDueSince !== null &&
    pastDueSince <= pastDueCutoff(now);
  return lapsed ? "FREE" : plan;
}

/**
 * Whether the row is a live Stripe subscription to a paid plan. One that is
 * past due counts however long: Stripe can still charge it.
 */
export function paysForPlan(
  subscription: Pick<
    Subscription,
    "plan" | "status" | "externalSubscriptionId"
  > | null,
): boolean {
  return (
    subscription !== null &&
    subscription.externalSubscriptionId !== null &&
    subscription.status !== "CANCELED" &&
    subscription.plan !== "FREE"
  );
}

/**
 * Decides which plan applies. An active complimentary plan applies unless
 * the account pays for a higher one, so a comp never lowers what a paying
 * account gets. When both are the same plan the comp applies, and the
 * account keeps paying until someone cancels the subscription in Stripe;
 * the admin page warns about that. Of two Team plans the larger number of
 * seats counts.
 */
export function resolveAccountPlan(
  subscription: Subscription | null,
  complimentary: ComplimentaryPlan | null,
  now: Date,
): AccountPlan {
  const paid = subscription ? grantedPlan(subscription, now) : "FREE";
  const paidSeats = paid === "TEAM" ? Math.max(1, subscription!.seats) : 1;
  if (complimentary && PLAN_RANK[complimentary.plan] >= PLAN_RANK[paid]) {
    return {
      plan: complimentary.plan,
      seats:
        complimentary.plan === "TEAM"
          ? Math.max(complimentary.seats, paidSeats)
          : 1,
      source: "complimentary",
      complimentary,
      subscription,
    };
  }
  return {
    plan: paid,
    seats: paidSeats,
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
  return resolveAccountPlan(subscription, complimentary, now);
}
