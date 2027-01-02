"use client";

import { useEffect, useState } from "react";

/**
 * Which button is busy while the browser leaves for Stripe, and its setter.
 * The button stays busy until the page is gone. A page that the browser kept
 * comes back as it was left, so nothing is busy once it shows again.
 */
export function useBusyUntilBack<T>(): [T | null, (busy: T | null) => void] {
  const [busy, setBusy] = useState<T | null>(null);
  useEffect(() => {
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(null);
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
  return [busy, setBusy];
}
