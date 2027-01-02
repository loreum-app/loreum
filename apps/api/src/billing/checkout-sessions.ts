import { createHash } from "node:crypto";
import type Stripe from "stripe";
import type { BillingInterval } from "./stripe-subscription";

/** The plan a checkout buys. Only Team has a number of seats to choose. */
export type CheckoutPlan = { plan: "PRO" } | { plan: "TEAM"; seats: number };

/** What someone chose to buy, and where they go back to afterwards. */
export interface Purchase {
  plan: CheckoutPlan;
  interval: BillingInterval;
  /** A path on the web app, from normalizeReturnTo. */
  returnTo?: string;
}

/** Where the payment form is: in the web app's own page, or on Stripe's. */
export type CheckoutPage = "embedded" | "hosted";

/**
 * An open session with less time left than this is replaced rather than
 * handed out again, so that it doesn't expire while someone types their card
 * number. Stripe keeps a session open for 24 hours.
 */
const MIN_TIME_LEFT_SECONDS = 60 * 60;

/** The metadata key that holds a session's purchaseKey. */
const PURCHASE_KEY = "loreumPurchase";

/** What Stripe needs to make the session of `purchase`. */
export function checkoutParams(
  page: CheckoutPage,
  purchase: Purchase,
  {
    userId,
    customer,
    price,
    webUrl,
  }: { userId: string; customer: string; price: string; webUrl: string },
): Stripe.Checkout.SessionCreateParams {
  const { paid, unpaid } = returnUrls(webUrl, purchase);
  const params: Stripe.Checkout.SessionCreateParams = {
    mode: "subscription",
    customer,
    client_reference_id: userId,
    line_items: [
      {
        price,
        quantity: purchase.plan.plan === "TEAM" ? purchase.plan.seats : 1,
      },
    ],
    // Prices are tax exclusive; Stripe Tax adds tax for the address
    // the customer gives, which Checkout saves to the customer.
    automatic_tax: { enabled: true },
    billing_address_collection: "required",
    customer_update: { address: "auto", name: "auto" },
    // Of the payment methods turned on in Stripe, only cards (with
    // Apple Pay and Google Pay) and Link. Stripe can't hold a later
    // change until it is paid with a bank debit, and a bank debit would
    // grant the plan days before its money arrives.
    allowed_payment_method_types: ["card", "link"],
    // Charged in USD, as the site and the account page say.
    adaptive_pricing: { enabled: false },
    // In flexible billing mode, which changePlan relies on, a switch
    // between monthly and yearly keeps the day the period started.
    subscription_data: {
      metadata: { userId },
      billing_mode: { type: "flexible" },
    },
    ...(page === "embedded"
      ? {
          ui_mode: "embedded_page",
          // The page itself says that the payment went through. The address
          // is for a payment that has to leave the page.
          redirect_on_completion: "if_required",
          return_url: paid,
        }
      : { success_url: paid, cancel_url: unpaid }),
  };
  return { ...params, metadata: { [PURCHASE_KEY]: purchaseKey(params) } };
}

/**
 * Whether `session` sells exactly what `params` would, and has enough time
 * left to be handed out again. A release that sells on other terms makes
 * other parameters, so it doesn't reuse the sessions of the one before.
 */
export function isReusable(
  session: Stripe.Checkout.Session,
  params: Stripe.Checkout.SessionCreateParams,
  now: Date,
): boolean {
  const key = (params.metadata as Stripe.MetadataParam)[PURCHASE_KEY];
  return (
    session.metadata?.[PURCHASE_KEY] === key &&
    session.expires_at - now.getTime() / 1000 >= MIN_TIME_LEFT_SECONDS
  );
}

function purchaseKey(params: Stripe.Checkout.SessionCreateParams): string {
  return createHash("sha256").update(JSON.stringify(params)).digest("hex");
}

/**
 * The web app's checkout page, which Stripe sends the browser back to: with
 * the session after paying, and with the same purchase when the customer
 * leaves Stripe's page without paying.
 */
function returnUrls(
  webUrl: string,
  { plan, interval, returnTo }: Purchase,
): { paid: string; unpaid: string } {
  const back =
    returnTo === undefined ? "" : `&return_to=${encodeURIComponent(returnTo)}`;
  const choice =
    plan.plan === "TEAM" ? `plan=team&seats=${plan.seats}` : "plan=pro";
  return {
    // Stripe puts the session's id in place of the braces.
    paid: `${webUrl}/checkout?session_id={CHECKOUT_SESSION_ID}${back}`,
    unpaid: `${webUrl}/checkout?${choice}&interval=${interval}${back}`,
  };
}
