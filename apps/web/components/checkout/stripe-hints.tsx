import { STRIPE_SCRIPT_URL } from "@/lib/checkout";

/**
 * Gets Stripe's script into the browser's cache on a page that leads to the
 * checkout. These are only hints: the script doesn't run here.
 */
export function StripeHints() {
  return (
    <>
      <link rel="preconnect" href={new URL(STRIPE_SCRIPT_URL).origin} />
      <link rel="prefetch" as="script" href={STRIPE_SCRIPT_URL} />
    </>
  );
}
