"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { BillingAvailability } from "@loreum/types";
import { api } from "@/lib/api";

const Availability = createContext<BillingAvailability | null>(null);

/**
 * Asks the API once which plans it sells, for every checkout button and plan
 * label inside. Until it answers, or if it can't, they go by `initial`, what
 * the page's server read.
 */
export function CheckoutAvailability({
  initial = null,
  children,
}: {
  initial?: BillingAvailability | null;
  children: React.ReactNode;
}) {
  const [availability, setAvailability] = useState(initial);
  useEffect(() => {
    api<BillingAvailability>("/billing/availability")
      .then(setAvailability)
      .catch(() => {});
  }, []);
  return <Availability value={availability}>{children}</Availability>;
}

/**
 * Which plans can be bought, or null while that isn't known. Use inside
 * CheckoutAvailability.
 */
export function useCheckoutAvailability(): BillingAvailability | null {
  return useContext(Availability);
}

/** Shows its children only when Team is known not to be on sale. */
export function UntilTeamIsSold({ children }: { children: React.ReactNode }) {
  return useCheckoutAvailability()?.team === false ? children : null;
}
