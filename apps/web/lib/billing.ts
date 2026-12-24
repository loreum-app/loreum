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

/**
 * Sets the number of Team seats. `currentSeats` is the number the page
 * shows; the API refuses the change when the plan has another by now. The
 * page then gets the current numbers through `onChange` before this throws
 * the refusal, so the owner decides again from them.
 */
export function changeSeats(
  change: { seats: number; currentSeats: number },
  onChange: ShowBilling,
): Promise<void> {
  return changeFromShown("/billing/seats", change, "seats_changed", onChange);
}

/** Sets the number of storage blocks, refused and reloaded like changeSeats. */
export function changeStorage(
  change: { blocks: number; currentBlocks: number },
  onChange: ShowBilling,
): Promise<void> {
  return changeFromShown(
    "/billing/storage-addon",
    change,
    "storage_changed",
    onChange,
  );
}

type ShowBilling = (billing: BillingSummary) => void | Promise<void>;

async function changeFromShown(
  path: string,
  change: object,
  outdated: "seats_changed" | "storage_changed",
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
    if (isRefusedAs(error, outdated)) await reload(onChange);
    throw error;
  }
}

function isRefusedAs(error: unknown, code: string): boolean {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    (error.body as { error?: unknown } | null)?.error === code
  );
}

/**
 * Gives the page the current numbers. When they can't be loaded, the page
 * keeps the old ones: the refusal shown next names the current number, and
 * the API refuses another change made from the old ones.
 */
async function reload(onChange: ShowBilling): Promise<void> {
  try {
    await onChange(await api<BillingSummary>("/billing/me"));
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
