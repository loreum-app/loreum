import type Stripe from "stripe";
import type { Plan, SubscriptionStatus } from "../../generated/prisma/client";
import type { StripeSettings } from "../config/app.config";

/**
 * The Stripe API version every request and webhook event uses: the version
 * the installed SDK's types describe. Change it only together with the SDK,
 * and set the webhook endpoint in the Stripe dashboard to the same version.
 */
export const STRIPE_API_VERSION = "2026-11-18.endive" as const;

/** Injection token of the Stripe client; null when Stripe is not configured. */
export const STRIPE_CLIENT = Symbol("STRIPE_CLIENT");

export type BillingInterval = "month" | "year";

/** What a Stripe subscription means for the account it belongs to. */
export interface SubscriptionState {
  plan: Plan;
  /** Seats paid for; 1 on any plan but Team. */
  seats: number;
  status: SubscriptionStatus;
  billingInterval: BillingInterval | null;
  currentPeriodEnd: Date | null;
  /** The subscription ends at currentPeriodEnd instead of renewing. */
  cancelAtPeriodEnd: boolean;
  /** Storage add-on blocks on the subscription. */
  addonBlocks: number;
  /**
   * Set while a change waits for its payment: when Stripe drops the change
   * if it is still unpaid. The fields above are the plan without the change.
   */
  changePayBy: Date | null;
  /** That change, and its cost. */
  pendingChange: PendingChange | null;
}

/** A change that waits for its payment: what the plan becomes once paid. */
export interface PendingChange {
  plan: "PRO" | "TEAM";
  billingInterval: BillingInterval;
  seats: number;
  addonBlocks: number;
  /** In cents, tax included; null when the invoice wasn't read with it. */
  amountDue: number | null;
}

/**
 * Stripe's subscription status as Loreum's. past_due keeps the plan while
 * Stripe retries the payment; once its retries run out Stripe moves the
 * subscription to canceled or unpaid (as its settings say), and both end
 * the paid plan. A plan past due for longer than that ends without Stripe
 * (see PAST_DUE_DAYS). incomplete has not been paid yet, and paused is not being
 * paid for, so neither grants it either.
 */
export function subscriptionStatus(
  status: Stripe.Subscription["status"],
): SubscriptionStatus {
  switch (status) {
    case "active":
    case "trialing":
      return "ACTIVE";
    case "past_due":
      return "PAST_DUE";
    default:
      return "CANCELED";
  }
}

/**
 * Whether Stripe charges for the subscription at a price that isn't one of
 * these, such as one replaced in the settings. Which plan was paid for can't
 * be told then.
 */
export function hasUnknownPrice(
  subscription: Stripe.Subscription,
  prices: SellingPrices,
): boolean {
  return (
    subscriptionStatus(subscription.status) !== "CANCELED" &&
    !subscriptionItems(subscription, prices).planItem
  );
}

/**
 * Reads the plan, period, and add-ons from a subscription's items. A
 * subscription without one of Loreum's plan prices grants no plan: it was
 * made outside Loreum, or with a price this configuration does not sell.
 */
export function subscriptionState(
  subscription: Stripe.Subscription,
  prices: SellingPrices,
): SubscriptionState {
  const { planItem, addonItem } = subscriptionItems(subscription, prices);
  if (!planItem) {
    return {
      plan: "FREE",
      seats: 1,
      status: "CANCELED",
      billingInterval: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      addonBlocks: 0,
      changePayBy: null,
      pendingChange: null,
    };
  }
  return {
    plan: planItem.plan,
    seats: planItem.plan === "TEAM" ? Math.max(1, planItem.quantity) : 1,
    status: subscriptionStatus(subscription.status),
    billingInterval: planItem.interval,
    currentPeriodEnd: new Date(planItem.currentPeriodEnd * 1000),
    // The customer portal schedules a cancellation with either field,
    // depending on the API version that made the change.
    cancelAtPeriodEnd:
      subscription.cancel_at_period_end || subscription.cancel_at !== null,
    addonBlocks: addonItem?.quantity ?? 0,
    changePayBy: subscription.pending_update
      ? new Date(subscription.pending_update.expires_at * 1000)
      : null,
    pendingChange: pendingChange(subscription, prices),
  };
}

function pendingChange(
  subscription: Stripe.Subscription,
  prices: SellingPrices,
): PendingChange | null {
  const changed = subscription.pending_update?.subscription_items;
  if (!changed) return null;
  const ids = new Set(changed.map(({ id }) => id));
  const { planItem, addonItem } = itemsFor(
    [...changed, ...subscription.items.data.filter(({ id }) => !ids.has(id))],
    prices,
  );
  if (!planItem) return null;
  const invoice = subscription.latest_invoice;
  return {
    plan: planItem.plan,
    billingInterval: planItem.interval,
    seats: planItem.plan === "TEAM" ? Math.max(1, planItem.quantity) : 1,
    addonBlocks: addonItem?.quantity ?? 0,
    amountDue:
      invoice && typeof invoice !== "string" ? invoice.amount_remaining : null,
  };
}

/** The prices Loreum sells, from StripeSettings. */
export type SellingPrices = Pick<
  StripeSettings,
  | "proMonthlyPrice"
  | "proYearlyPrice"
  | "storageAddonMonthlyPrice"
  | "storageAddonYearlyPrice"
  | "team"
>;

/** The item of a subscription that pays for its plan. */
export interface PlanItem {
  id: string;
  plan: "PRO" | "TEAM";
  interval: BillingInterval;
  /** Seats on Team. */
  quantity: number;
  currentPeriodEnd: number;
}

/** A subscription's plan item and storage add-on item, either interval. */
export function subscriptionItems(
  subscription: Stripe.Subscription,
  prices: SellingPrices,
): {
  planItem: PlanItem | undefined;
  addonItem: Stripe.SubscriptionItem | undefined;
} {
  return itemsFor(subscription.items.data, prices);
}

function itemsFor(
  items: Stripe.SubscriptionItem[],
  prices: SellingPrices,
): {
  planItem: PlanItem | undefined;
  addonItem: Stripe.SubscriptionItem | undefined;
} {
  return {
    planItem: items.flatMap((item) => planItemOf(item, prices) ?? [])[0],
    addonItem: items.find(
      (item) =>
        item.price.id === prices.storageAddonMonthlyPrice ||
        item.price.id === prices.storageAddonYearlyPrice,
    ),
  };
}

function planItemOf(
  item: Stripe.SubscriptionItem,
  prices: SellingPrices,
): PlanItem | null {
  for (const interval of ["month", "year"] as const) {
    for (const plan of ["PRO", "TEAM"] as const) {
      if (item.price.id === pricesFor(interval, prices)[plan]) {
        return {
          id: item.id,
          plan,
          interval,
          quantity: item.quantity ?? 1,
          currentPeriodEnd: item.current_period_end,
        };
      }
    }
  }
  return null;
}

/**
 * The plan and add-on prices billed every `interval`. TEAM is null while
 * this configuration doesn't sell it.
 */
export function pricesFor(
  interval: BillingInterval,
  prices: SellingPrices,
): { PRO: string; TEAM: string | null; addon: string } {
  return interval === "year"
    ? {
        PRO: prices.proYearlyPrice,
        TEAM: prices.team?.yearlyPrice ?? null,
        addon: prices.storageAddonYearlyPrice,
      }
    : {
        PRO: prices.proMonthlyPrice,
        TEAM: prices.team?.monthlyPrice ?? null,
        addon: prices.storageAddonMonthlyPrice,
      };
}

/**
 * Every event the webhook acts on. The endpoint in Stripe must send these;
 * `stripe:setup` checks that it does.
 */
export const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.subscription.pending_update_applied",
  "customer.subscription.pending_update_expired",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.payment_action_required",
  "invoice.finalization_failed",
  "charge.dispute.created",
] as const;

/**
 * The subscription a webhook event is about, or null for an event Loreum
 * does not act on. Every handled event leads to the subscription, whose
 * current state is then read from Stripe, so the order events arrive in
 * does not matter.
 */
export function subscriptionIdOf(event: Stripe.Event): string | null {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      if (session.mode !== "subscription" || !session.subscription) {
        return null;
      }
      return idOf(session.subscription);
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
    case "customer.subscription.pending_update_applied":
    case "customer.subscription.pending_update_expired":
      return event.data.object.id;
    case "invoice.paid":
    case "invoice.payment_failed":
    case "invoice.payment_action_required":
    case "invoice.finalization_failed": {
      const subscription =
        event.data.object.parent?.subscription_details?.subscription;
      return subscription ? idOf(subscription) : null;
    }
    default:
      return null;
  }
}

/** The account a checkout was started for, from a checkout event. */
export function checkoutUserIdOf(event: Stripe.Event): string | null {
  return event.type === "checkout.session.completed"
    ? event.data.object.client_reference_id
    : null;
}

/** The id of a Stripe object that may have been expanded. */
export function idOf(value: string | { id: string }): string {
  return typeof value === "string" ? value : value.id;
}
