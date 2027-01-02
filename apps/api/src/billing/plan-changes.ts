import { ConflictException, HttpStatus } from "@nestjs/common";
import type { PaidPlan, PlanChange } from "@loreum/types";
import type Stripe from "stripe";
import type { StripeSettings } from "../config/app.config";
import {
  pricesFor,
  subscriptionItems,
  subscriptionState,
} from "./stripe-subscription";

/** What a change costs now, worked out by Stripe. Amounts are in cents. */
export interface ChangeQuote {
  /** The moment Stripe prorated from, in Unix seconds. */
  prorationDate: number;
  /** Charged now, tax included. */
  dueNow: number;
  /** The tax in it. */
  tax: number;
  /** Earlier credit that pays for part of it. */
  creditUsed: number;
  /** Unused time that becomes credit for the coming payments. */
  credit: number;
  /** When the plan next renews after the change; null when it is set to end. */
  renewsAt: Date | null;
}

/** The part of a quote that the owner agreed to. */
export type AgreedQuote = Pick<
  ChangeQuote,
  "prorationDate" | "dueNow" | "credit"
>;

/** How long after a quote it can be agreed to. */
const QUOTE_LASTS_S = 15 * 60;

export const TEAM_NOT_SOLD = "The Team plan isn't on sale here.";
const PLAN_ENDS =
  "Your plan is set to end. Renew it under Manage billing first.";

/**
 * For a change that costs more: it is invoiced at once and waits for the
 * payment, so nothing unpaid is granted. When the card is declined, or the
 * bank asks the owner to confirm, the change stays pending: the owner can pay
 * the invoice on Stripe's page (see openPayment). Stripe voids the invoice
 * and drops the change after 23 hours, at the end of the period if that comes
 * first, and as soon as another change is made, so only one can ever be paid.
 */
const ONCE_PAID = {
  proration_behavior: "always_invoice",
  payment_behavior: "pending_if_incomplete",
} as const;
/**
 * For one that costs less: it applies now, and the unused time is at once
 * credit on the customer's balance, which pays for the coming invoices.
 */
const CREDITED = { proration_behavior: "always_invoice" } as const;

/** What a change does to the subscription in Stripe. */
export interface PlannedUpdate {
  items: Stripe.SubscriptionUpdateParams.Item[];
  behavior: Pick<
    Stripe.SubscriptionUpdateParams,
    "proration_behavior" | "payment_behavior"
  >;
  /** The plan with the change made. */
  target: PaidPlan;
  /** Seats or storage the account has now and the target doesn't. */
  takesAway: boolean;
}

/** A subscription's plan; null when it has none of Loreum's prices. */
export function paidPlanOf(
  subscription: Stripe.Subscription,
  settings: StripeSettings,
): PaidPlan | null {
  const { planItem, addonItem } = subscriptionItems(subscription, settings);
  return (
    (planItem && {
      plan: planItem.plan,
      interval: planItem.interval,
      seats: planItem.plan === "TEAM" ? planItem.quantity : 1,
      blocks: addonItem?.quantity ?? 0,
    }) ??
    null
  );
}

/**
 * The update that makes `change` to a subscription with a plan. `shown` is
 * the plan on the owner's page: once the subscription differs from it, the
 * change is refused, since its price would be another than the one they saw,
 * and adding to an old number could take away. It is null when
 * the subscription already is what the owner asked for, so a repeated request
 * succeeds without a second charge, or the refusal of a change that can't be
 * made.
 */
export function planUpdate(
  change: PlanChange,
  shown: PaidPlan,
  subscription: Stripe.Subscription,
  settings: StripeSettings,
): PlannedUpdate | ConflictException | null {
  const current = paidPlanOf(subscription, settings)!;
  const target = targetOf(change, shown);
  if (samePlan(current, target)) return null;
  if (!samePlan(current, shown)) return planChanged(current);
  const { planItem, addonItem } = subscriptionItems(subscription, settings);
  const ends = subscriptionState(subscription, settings).cancelAtPeriodEnd;
  const planned = (
    items: Stripe.SubscriptionUpdateParams.Item[],
    costsMore: boolean,
  ): PlannedUpdate => ({
    items,
    // Credit on a plan set to end would never pay for anything.
    behavior: costsMore
      ? ONCE_PAID
      : ends
        ? { proration_behavior: "none" }
        : CREDITED,
    target,
    takesAway: !costsMore,
  });
  const plan = { id: planItem!.id };
  const prices = pricesFor(target.interval, settings);
  switch (change.change) {
    case "seats":
      if (current.plan !== "TEAM") {
        return new ConflictException("Seats need the Team plan.");
      }
      return planned(
        [{ ...plan, quantity: change.seats }],
        change.seats > current.seats,
      );
    case "storage": {
      const quantity = change.blocks;
      const item = addonItem
        ? { id: addonItem.id, price: prices.addon, quantity }
        : { price: prices.addon, quantity };
      return planned(
        quantity === 0 ? [{ id: addonItem!.id, deleted: true }] : [item],
        quantity > current.blocks,
      );
    }
    case "team":
      if (current.plan === "TEAM") {
        return new ConflictException(
          "You're already on the Team plan. Change its number of seats instead.",
        );
      }
      if (prices.TEAM === null) return new ConflictException(TEAM_NOT_SOLD);
      return planned(
        [{ ...plan, price: prices.TEAM, quantity: change.seats }],
        true,
      );
    case "pro":
      return planned([{ ...plan, price: prices.PRO, quantity: 1 }], false);
    case "interval":
      // Stripe keeps the end date through the switch, so the owner would pay
      // for a year and lose it on that day.
      if (ends) return new ConflictException(PLAN_ENDS);
      return planned(
        [
          // A subscription on Team was read by its price, so it is set.
          {
            ...plan,
            price: prices[current.plan]!,
            quantity: planItem!.quantity,
          },
          // A subscription's items share one interval, so the add-on moves too.
          ...(addonItem
            ? [
                {
                  id: addonItem.id,
                  price: prices.addon,
                  quantity: current.blocks,
                },
              ]
            : []),
        ],
        true,
      );
  }
}

function targetOf(change: PlanChange, shown: PaidPlan): PaidPlan {
  switch (change.change) {
    case "seats":
      return { ...shown, seats: change.seats };
    case "storage":
      return { ...shown, blocks: change.blocks };
    case "team":
      return { ...shown, plan: "TEAM", seats: change.seats };
    case "pro":
      return { ...shown, plan: "PRO", seats: 1 };
    case "interval":
      return { ...shown, interval: change.interval };
  }
}

function samePlan(a: PaidPlan, b: PaidPlan): boolean {
  return (
    a.plan === b.plan &&
    a.interval === b.interval &&
    a.seats === b.seats &&
    a.blocks === b.blocks
  );
}

/** What Stripe's preview of the change's invoice says it costs. */
export function quoteOf(
  invoice: Pick<
    Stripe.Invoice,
    "total" | "amount_due" | "total_taxes" | "lines"
  >,
  prorationDate: number,
  renewsAt: Date | null,
): ChangeQuote {
  const charged = invoice.total > 0;
  const tax = (invoice.total_taxes ?? []).reduce(
    (sum, { amount, tax_behavior }) =>
      tax_behavior === "exclusive" ? sum + amount : sum,
    0,
  );
  return {
    prorationDate,
    dueNow: charged ? invoice.amount_due : 0,
    tax: charged ? tax : 0,
    creditUsed: charged ? invoice.total - invoice.amount_due : 0,
    credit: charged ? 0 : 0 - invoice.total,
    renewsAt: renewsAt && lastPeriodEnd(invoice.lines.data, renewsAt),
  };
}

/** A switch to yearly billing renews when the invoiced year ends. */
function lastPeriodEnd(
  lines: Pick<Stripe.InvoiceLineItem, "amount" | "period">[],
  renewsAt: Date,
): Date {
  const ends = lines
    .filter((line) => line.amount > 0)
    .map((line) => line.period.end * 1000);
  return ends.length === 0 ? renewsAt : new Date(Math.max(...ends));
}

/**
 * The earliest moment, in Unix seconds, that a change can be prorated from:
 * when the subscription's latest invoice was made. Renewals and the changes
 * made here that cost or credit anything each make one. From before then, the
 * time of seats or storage bought since would be credited from before they
 * were paid for. Stripe refuses a moment before the period started.
 * `subscription` is read with its latest invoice.
 */
export function earliestProration(subscription: Stripe.Subscription): number {
  const invoice = subscription.latest_invoice;
  return Math.max(
    ...subscription.items.data.map((item) => item.current_period_start),
    invoice && typeof invoice !== "string" ? invoice.created : 0,
  );
}

/**
 * Whether the owner agreed to `agreed` too long ago, or before the
 * subscription last changed.
 */
export function isOutdated(
  agreed: AgreedQuote,
  subscription: Stripe.Subscription,
  now: Date,
): boolean {
  const seconds = now.getTime() / 1000;
  const earliest = earliestProration(subscription);
  return (
    agreed.prorationDate > Math.max(seconds, earliest) ||
    agreed.prorationDate < seconds - QUOTE_LASTS_S ||
    agreed.prorationDate < earliest
  );
}

/**
 * Refuses a change whose price is no longer the one the owner agreed to.
 * The web app knows it by its `error` code and shows the new price.
 */
export function quoteOutdated(): ConflictException {
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: "quote_outdated",
    message: "The price changed, so nothing was charged. Check the new one.",
  });
}

/**
 * Refuses a change chosen from an outdated page. The web app knows it by its
 * `error` code, and loads the plan again before it shows the message.
 */
function planChanged(current: PaidPlan): ConflictException {
  const seats =
    current.plan === "TEAM"
      ? `${current.seats} ${current.seats === 1 ? "seat" : "seats"} and `
      : "";
  const storage =
    current.blocks === 0
      ? "no extra storage"
      : `${current.blocks} ${current.blocks === 1 ? "block" : "blocks"} of extra storage`;
  return planChangedError(
    `Your plan changed since this page loaded, so nothing was changed now. It's ${current.plan === "TEAM" ? "Team" : "Pro"}, billed ${current.interval === "year" ? "yearly" : "monthly"}, with ${seats}${storage}. Check the price, then try again.`,
  );
}

/** A refusal that tells the web app to load the plan again. */
export function planChangedError(message: string): ConflictException {
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: "plan_changed",
    message,
  });
}
