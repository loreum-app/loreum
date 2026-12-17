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
  status: SubscriptionStatus;
  billingInterval: BillingInterval | null;
  currentPeriodEnd: Date | null;
  /** The subscription ends at currentPeriodEnd instead of renewing. */
  cancelAtPeriodEnd: boolean;
  /** Storage add-on blocks on the subscription. */
  addonBlocks: number;
}

/**
 * Stripe's subscription status as Loreum's. past_due keeps the plan while
 * Stripe retries the payment; once its retries run out Stripe moves the
 * subscription to canceled or unpaid (as its settings say), and both end
 * the paid plan. incomplete has not been paid yet, and paused is not being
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
 * Reads the plan, period, and add-ons from a subscription's items. A
 * subscription without one of Loreum's Pro prices grants no plan: it was
 * made outside Loreum, or with a price this configuration does not sell.
 */
export function subscriptionState(
  subscription: Stripe.Subscription,
  prices: SellingPrices,
): SubscriptionState {
  const { proItem, addonItem } = subscriptionItems(subscription, prices);
  if (!proItem) {
    return {
      plan: "FREE",
      status: "CANCELED",
      billingInterval: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      addonBlocks: 0,
    };
  }
  return {
    plan: "PRO",
    status: subscriptionStatus(subscription.status),
    billingInterval:
      proItem.price.id === prices.proYearlyPrice ? "year" : "month",
    currentPeriodEnd: new Date(proItem.current_period_end * 1000),
    // The customer portal schedules a cancellation with either field,
    // depending on the API version that made the change.
    cancelAtPeriodEnd:
      subscription.cancel_at_period_end || subscription.cancel_at !== null,
    addonBlocks: addonItem?.quantity ?? 0,
  };
}

/** The prices Loreum sells, from StripeSettings. */
export type SellingPrices = Pick<
  StripeSettings,
  | "proMonthlyPrice"
  | "proYearlyPrice"
  | "storageAddonMonthlyPrice"
  | "storageAddonYearlyPrice"
>;

/** A subscription's Pro item and storage add-on item, either interval. */
export function subscriptionItems(
  subscription: Stripe.Subscription,
  prices: SellingPrices,
): {
  proItem: Stripe.SubscriptionItem | undefined;
  addonItem: Stripe.SubscriptionItem | undefined;
} {
  const items = subscription.items.data;
  return {
    proItem: items.find(
      (item) =>
        item.price.id === prices.proMonthlyPrice ||
        item.price.id === prices.proYearlyPrice,
    ),
    addonItem: items.find(
      (item) =>
        item.price.id === prices.storageAddonMonthlyPrice ||
        item.price.id === prices.storageAddonYearlyPrice,
    ),
  };
}

/** The Pro and add-on prices billed every `interval`. */
export function pricesFor(interval: BillingInterval, prices: SellingPrices) {
  return interval === "year"
    ? { pro: prices.proYearlyPrice, addon: prices.storageAddonYearlyPrice }
    : { pro: prices.proMonthlyPrice, addon: prices.storageAddonMonthlyPrice };
}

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
      return event.data.object.id;
    case "invoice.paid":
    case "invoice.payment_failed": {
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

function idOf(value: string | { id: string }): string {
  return typeof value === "string" ? value : value.id;
}
