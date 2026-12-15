import { api } from "@/lib/api";

export type BillingInterval = "month" | "year";

/**
 * Starts a Stripe Checkout for Pro and sends the browser to it. Throws
 * ApiError when the API refuses, for example for an account that already
 * pays.
 */
export async function startCheckout(interval: BillingInterval): Promise<void> {
  const { url } = await api<{ url: string }>("/billing/checkout", {
    method: "POST",
    body: JSON.stringify({ interval }),
  });
  window.location.assign(url);
}

/** Opens Stripe's billing portal for the signed-in account. */
export async function openBillingPortal(): Promise<void> {
  const { url } = await api<{ url: string }>("/billing/portal", {
    method: "POST",
  });
  window.location.assign(url);
}

/** A date from the API as "January 31, 2027". */
export function formatBillingDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}
