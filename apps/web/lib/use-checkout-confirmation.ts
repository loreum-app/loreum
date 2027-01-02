"use client";

import { useEffect, useRef, useState } from "react";

/** How often, and how many times, to look for a finished checkout's plan. */
const CHECKOUT_POLL_MS = 2_000;
const CHECKOUT_POLL_TRIES = 10;

/**
 * For a page that Stripe sends the browser back to with ?checkout=success, as
 * it does for checkouts started before 0.22.1. The plan reaches the
 * account a few seconds after the payment, so while `waiting` the page calls
 * `look` again and again, which loads what shows the plan. "slow" once it
 * stopped looking.
 */
export function useCheckoutConfirmation(
  waiting: boolean,
  look: () => Promise<unknown>,
): "waiting" | "slow" | null {
  const [tries, setTries] = useState(0);
  const latest = useRef(look);
  useEffect(() => {
    latest.current = look;
  });
  useEffect(() => {
    if (!waiting || tries >= CHECKOUT_POLL_TRIES) return;
    const timer = window.setTimeout(() => {
      latest
        .current()
        // A failed read counts as a try; the next one may succeed.
        .catch(() => {})
        .finally(() => setTries((n) => n + 1));
    }, CHECKOUT_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [waiting, tries]);
  if (!waiting) return null;
  return tries >= CHECKOUT_POLL_TRIES ? "slow" : "waiting";
}
