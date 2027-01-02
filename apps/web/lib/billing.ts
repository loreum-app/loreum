import type {
  BillingSummary,
  ChangeQuote,
  PaidPlan,
  PaidSubscription,
  PlanChange,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { MAX_TEAM_SEATS } from "@/lib/plans";

export type BillingInterval = "month" | "year";

/**
 * Starts a Stripe Checkout for Pro, or for Team when `team` is given, and
 * sends the browser to it. Stripe sends
 * the browser back to `returnTo`, a path on this site, with checkout=success
 * added after paying; without it, to the account page. Throws ApiError when
 * the API refuses, for example for an account that already pays.
 */
export async function startCheckout(
  interval: BillingInterval,
  { team, returnTo }: { team?: { seats: number }; returnTo?: string } = {},
): Promise<void> {
  const { url } = await api<{ url: string }>("/billing/checkout", {
    method: "POST",
    body: JSON.stringify({
      interval,
      ...(team && { plan: "TEAM", seats: team.seats }),
      returnTo,
    }),
  });
  window.location.assign(url);
}

/** The plan a page shows, which every change to it names; null without one. */
export function paidPlanOf(
  subscription: PaidSubscription | null,
): PaidPlan | null {
  if (
    !subscription ||
    subscription.plan === "FREE" ||
    !subscription.billingInterval
  ) {
    return null;
  }
  return {
    plan: subscription.plan,
    interval: subscription.billingInterval,
    seats: subscription.seats,
    blocks: subscription.addonBlocks,
  };
}

/**
 * Shows the account's current billing, and may load the rest of the page
 * again. `refusal` is set when a change was refused because the page was
 * outdated, or waits for the owner to pay. The control that asked shows it too, unless the plan the
 * account has now doesn't offer that control.
 */
export type ShowBilling = (
  billing: BillingSummary,
  refusal?: string,
) => void | Promise<void>;

/**
 * The Team seats to suggest to an account without them: one for the owner and
 * one for each co-author it has, read-only ones included, or for a first one.
 */
export function suggestedTeamSeats(
  billing: Pick<BillingSummary, "membersOverLimit">,
): number {
  const coAuthors = billing.membersOverLimit?.authors?.count ?? 1;
  return Math.min(MAX_TEAM_SEATS, 1 + coAuthors);
}

/**
 * What a change to the plan costs now. When the API answers that the plan is
 * another by now, the page gets the current one before this throws.
 */
export async function previewChange(
  change: PlanChange,
  shown: PaidPlan,
  onChange: ShowBilling,
): Promise<ChangeQuote> {
  try {
    return await api<ChangeQuote>("/billing/change/preview", {
      method: "POST",
      body: JSON.stringify(requestOf(change, shown)),
    });
  } catch (error) {
    if (showsOldPlan(error)) await reload(onChange, error.message);
    throw error;
  }
}

/**
 * Makes a change to the plan at the price the owner saw in `quote`. When the
 * API answers that the plan is another
 * by now, or that the change waits for a payment, the page gets the current
 * plan through `onChange` before this throws the answer: the owner decides
 * again from it, or finds the button that opens the payment.
 */
export async function changePlan(
  change: PlanChange,
  shown: PaidPlan,
  quote: ChangeQuote,
  onChange: ShowBilling,
): Promise<void> {
  try {
    await onChange(
      await api<BillingSummary>("/billing/change", {
        method: "PUT",
        body: JSON.stringify({
          ...requestOf(change, shown),
          prorationDate: quote.prorationDate,
          dueNow: quote.dueNow,
          credit: quote.credit,
        }),
      }),
    );
  } catch (error) {
    if (showsOldPlan(error)) await reload(onChange, error.message);
    throw error;
  }
}

function requestOf(change: PlanChange, shown: PaidPlan) {
  return {
    ...change,
    currentPlan: shown.plan,
    currentInterval: shown.interval,
    currentSeats: shown.seats,
    currentBlocks: shown.blocks,
  };
}

/** Whether the API refused a change because its price is another by now. */
export function isQuoteOutdated(error: unknown): boolean {
  return errorCode(error) === "quote_outdated";
}

function errorCode(error: unknown): unknown {
  return error instanceof ApiError
    ? (error.body as { error?: unknown } | null)?.error
    : undefined;
}

/** Whether the API's answer means the plan on the page is no longer current. */
function showsOldPlan(error: unknown): error is ApiError {
  const code = errorCode(error);
  return code === "plan_changed" || code === "payment_unfinished";
}

/**
 * Gives the page the current plan. When it can't be loaded, the page keeps
 * the old one: the refusal shown next describes the current plan, and the
 * API refuses another change made from the old one.
 */
async function reload(onChange: ShowBilling, refusal: string): Promise<void> {
  try {
    await onChange(await api<BillingSummary>("/billing/me"), refusal);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
  }
}

/**
 * Opens Stripe's page for a payment the account still owes. When nothing is
 * left to pay, the page gets the current plan before this throws.
 */
export async function openPayment(onChange: ShowBilling): Promise<void> {
  try {
    const { url } = await api<{ url: string }>("/billing/payment", {
      method: "POST",
    });
    window.location.assign(url);
  } catch (error) {
    if (showsOldPlan(error)) await reload(onChange, error.message);
    throw error;
  }
}

/** Opens Stripe's billing portal for the signed-in account. */
export async function openBillingPortal(): Promise<void> {
  const { url } = await api<{ url: string }>("/billing/portal", {
    method: "POST",
  });
  window.location.assign(url);
}

/**
 * A billing date from the API as "January 15, 2027": a renewal, a
 * complimentary plan's end, a read-only deadline. All are read in UTC, so
 * every billing date shows the same day everywhere. A period that ends at
 * midnight UTC on January 15 would otherwise show as January 14 in a time
 * zone west of UTC, and complimentary end dates are calendar days stored at
 * midnight UTC.
 */
export function formatBillingDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

const PLAN_NAMES = { FREE: "Free", PRO: "Pro", TEAM: "Team" } as const;

/** An amount in cents as "$12.60". */
export function formatCents(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

/** A plan's name as the app shows it. */
export function planName(plan: keyof typeof PLAN_NAMES): string {
  return PLAN_NAMES[plan];
}
