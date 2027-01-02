import type { CheckoutResult, CheckoutStart } from "@loreum/types";
import { api } from "@/lib/api";
import type { BillingInterval } from "@/lib/billing";
import { MAX_TEAM_SEATS } from "@/lib/plans";
import { safeReturnTo } from "@/lib/return-to";

/** The page with the payment form. Only its policy lets Stripe in (proxy.ts). */
export const CHECKOUT_PATH = "/checkout";

/**
 * The script that @stripe/stripe-js loads on the checkout page. The pages
 * that lead there fetch it ahead of time, so keep the two the same.
 */
export const STRIPE_SCRIPT_URL = "https://js.stripe.com/endive/stripe.js";

/** What someone chose to buy, and the page on this site they came from. */
export interface CheckoutChoice {
  plan: "PRO" | "TEAM";
  interval: BillingInterval;
  /** Team seats, the owner's included; 1 on Pro. */
  seats: number;
  returnTo: string | null;
}

/** The checkout page's address for a choice. The API writes the same one. */
export function checkoutPath(choice: CheckoutChoice): string {
  const params = new URLSearchParams(
    choice.plan === "TEAM"
      ? { plan: "team", seats: String(choice.seats) }
      : { plan: "pro" },
  );
  params.set("interval", choice.interval);
  if (choice.returnTo) params.set("return_to", choice.returnTo);
  return `${CHECKOUT_PATH}?${params}`;
}

/**
 * The checkout page's address once the form says that `sessionId` is paid.
 * `paid` tells the page so after a reload too; the address Stripe returns to
 * doesn't have it.
 */
export function paidPath(sessionId: string, returnTo: string | null): string {
  const params = new URLSearchParams({ session_id: sessionId, paid: "1" });
  if (returnTo) params.set("return_to", returnTo);
  return `${CHECKOUT_PATH}?${params}`;
}

/** The choice in the checkout page's address, or null when there is none. */
export function choiceFrom(
  params: Pick<URLSearchParams, "get">,
): CheckoutChoice | null {
  const interval = params.get("interval");
  const plan = params.get("plan");
  if (interval !== "month" && interval !== "year") return null;
  const returnTo = safeReturnTo(params.get("return_to"));
  if (plan === "pro") return { plan: "PRO", interval, seats: 1, returnTo };
  const seats = Number(params.get("seats"));
  return plan === "team" &&
    Number.isInteger(seats) &&
    seats >= 1 &&
    seats <= MAX_TEAM_SEATS
    ? { plan: "TEAM", interval, seats, returnTo }
    : null;
}

/**
 * Opens the checkout page. It is loaded as a new document, because the
 * browser keeps a document's Content-Security-Policy while the app moves from
 * page to page, and only the checkout page's lets Stripe's form in.
 */
export function openCheckout(choice: CheckoutChoice): void {
  window.location.assign(checkoutPath(choice));
}

/**
 * Gets the checkout of a choice: a payment form to show here, or Stripe's own
 * page. The API hands out the open one again for the same choice. `replace`
 * ends one that was opened on Stripe's page, to pay here instead.
 */
export function startCheckout(
  { plan, interval, seats, returnTo }: CheckoutChoice,
  { page, replace }: { page: "here" | "stripe"; replace?: boolean },
): Promise<CheckoutStart> {
  return api<CheckoutStart>("/billing/checkout", {
    method: "POST",
    body: JSON.stringify({
      interval,
      ...(plan === "TEAM" && { plan, seats }),
      ...(returnTo && { returnTo }),
      ...(page === "here" && { embedded: true }),
      ...(replace && { replace }),
    }),
  });
}

/** What became of a checkout. A paid one's plan is on the account by then. */
export function confirmCheckout(sessionId: string): Promise<CheckoutResult> {
  return api<CheckoutResult>("/billing/checkout/confirm", {
    method: "POST",
    body: JSON.stringify({ sessionId }),
  });
}

const UNFINISHED_KEY = "loreum:checkout";
/** Stripe closes a checkout after a day. */
const UNFINISHED_MS = 24 * 60 * 60 * 1000;

/** A checkout this browser opened and hasn't seen the end of. */
export interface UnfinishedCheckout {
  sessionId: string;
  /** The checkout page's address for the same choice. */
  path: string;
  openedAt: number;
}

export function rememberCheckout(
  sessionId: string,
  choice: CheckoutChoice,
): void {
  const unfinished: UnfinishedCheckout = {
    sessionId,
    path: checkoutPath(choice),
    openedAt: Date.now(),
  };
  try {
    window.localStorage.setItem(UNFINISHED_KEY, JSON.stringify(unfinished));
  } catch {
    // Without storage, leaving the checkout just shows no note.
  }
}

export function unfinishedCheckout(): UnfinishedCheckout | null {
  try {
    const stored = JSON.parse(
      window.localStorage.getItem(UNFINISHED_KEY) ?? "null",
    ) as Partial<UnfinishedCheckout> | null;
    if (
      typeof stored?.sessionId !== "string" ||
      typeof stored.openedAt !== "number" ||
      stored.openedAt < Date.now() - UNFINISHED_MS
    ) {
      return null;
    }
    const path = safeReturnTo(stored.path);
    return path?.startsWith(`${CHECKOUT_PATH}?`)
      ? { sessionId: stored.sessionId, openedAt: stored.openedAt, path }
      : null;
  } catch {
    return null;
  }
}

export function forgetCheckout(): void {
  try {
    window.localStorage.removeItem(UNFINISHED_KEY);
  } catch {
    // Nothing was stored either.
  }
}
