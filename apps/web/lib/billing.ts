import type { BillingSummary } from "@loreum/types";
import { api, ApiError } from "@/lib/api";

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

/** The plan and billing period a page shows. */
export interface ShownPlan {
  currentPlan: "PRO" | "TEAM";
  currentInterval: BillingInterval;
}

/**
 * Shows the account's current billing, and may load the rest of the page
 * again. `refusal` is set when a change was refused because the page was
 * outdated. The control that asked shows it too, unless the plan the
 * account has now doesn't offer that control.
 */
export type ShowBilling = (
  billing: BillingSummary,
  refusal?: string,
) => void | Promise<void>;

/** Sets the number of Team seats (see changeFromShown). */
export function changeSeats(
  change: ShownPlan & { seats: number; currentSeats: number },
  onChange: ShowBilling,
): Promise<void> {
  return changeFromShown("/billing/seats", change, onChange);
}

/** Sets the number of storage blocks (see changeFromShown). */
export function changeStorage(
  change: ShownPlan & { blocks: number; currentBlocks: number },
  onChange: ShowBilling,
): Promise<void> {
  return changeFromShown("/billing/storage-addon", change, onChange);
}

/** Moves a paid Pro plan to Team (see changeFromShown). */
export function moveToTeam(
  change: ShownPlan & { seats: number },
  onChange: ShowBilling,
): Promise<void> {
  return changeFromShown("/billing/team", change, onChange);
}

/**
 * Sends a change along with the plan the page shows. The API refuses it when
 * the account's plan, billing period, or numbers are others by now. The page
 * then gets the current ones through `onChange` before this throws the
 * refusal, so the owner decides again from them.
 */
async function changeFromShown(
  path: string,
  change: ShownPlan,
  onChange: ShowBilling,
): Promise<void> {
  try {
    await onChange(
      await api<BillingSummary>(path, {
        method: "PUT",
        body: JSON.stringify(change),
      }),
    );
  } catch (error) {
    if (isPlanChanged(error)) await reload(onChange, error.message);
    throw error;
  }
}

function isPlanChanged(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    (error.body as { error?: unknown } | null)?.error === "plan_changed"
  );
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

/** A plan's name as the app shows it. */
export function planName(plan: keyof typeof PLAN_NAMES): string {
  return PLAN_NAMES[plan];
}
