"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { BillingAvailability } from "@loreum/types";
import { api } from "@/lib/api";

const NOTHING_SOLD: BillingAvailability = { checkout: false, team: false };

const Availability = createContext<BillingAvailability>(NOTHING_SOLD);

/**
 * Asks the server once which plans it sells, for every checkout button and
 * plan label inside. Nothing is on sale until it answers, or if it can't.
 */
export function CheckoutAvailability({
  children,
}: {
  children: React.ReactNode;
}) {
  const [availability, setAvailability] = useState(NOTHING_SOLD);
  useEffect(() => {
    api<BillingAvailability>("/billing/availability")
      .then(setAvailability)
      .catch(() => setAvailability(NOTHING_SOLD));
  }, []);
  return <Availability value={availability}>{children}</Availability>;
}

/** Which plans can be bought; use inside CheckoutAvailability. */
export function useCheckoutAvailability(): BillingAvailability {
  return useContext(Availability);
}

/** Shows its children only while Team is not on sale. */
export function UntilTeamIsSold({ children }: { children: React.ReactNode }) {
  return useCheckoutAvailability().team ? null : children;
}
