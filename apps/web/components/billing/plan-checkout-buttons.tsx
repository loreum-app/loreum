"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { BillingSummary } from "@loreum/types";
import { cn } from "@/lib/utils";
import { useBusyUntilBack } from "@/lib/use-busy-until-back";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import {
  planName,
  suggestedTeamSeats,
  type BillingInterval,
} from "@/lib/billing";
import { checkoutPath, openCheckout } from "@/lib/checkout";
import { MAX_TEAM_SEATS, planPrice, teamPrice } from "@/lib/plans";
import { StripeHints } from "@/components/checkout/stripe-hints";
import { primaryCta, secondaryCta } from "@/components/landing/cta-styles";
import { useCheckoutAvailability } from "./checkout-availability";

function NotSold({ children }: { children: string }) {
  return (
    <span
      aria-disabled
      className={cn(secondaryCta, "w-full cursor-not-allowed opacity-60")}
    >
      {children}
    </span>
  );
}

/** In place of the buttons while nobody knows whether the plan is on sale. */
function PriceOnly({ plan }: { plan: "PRO" | "TEAM" }) {
  const price = (interval: BillingInterval) =>
    planPrice({ plan, interval, seats: 1, blocks: 0 });
  return (
    <p className="text-sm text-muted-foreground">
      {planName(plan)} is {price("month")} or {price("year")}
      {plan === "TEAM" && " for each seat"}.
    </p>
  );
}

/**
 * The Pro card's buttons, which lead to the checkout page; a signed-out
 * visitor signs in on the way. While the server sells no plans they read
 * "Coming soon". With `returnTo`, a path on this site, the checkout leads back
 * there. Use inside CheckoutAvailability.
 */
export function ProCheckoutButtons({ returnTo }: { returnTo?: string } = {}) {
  const available = useCheckoutAvailability();
  if (!available) return <PriceOnly plan="PRO" />;
  if (!available.checkout) return <NotSold>Coming soon</NotSold>;
  return <CheckoutButtons plan="PRO" returnTo={returnTo} />;
}

/** The Team card's seat count and buttons, which work like Pro's. */
export function TeamCheckoutButtons() {
  const available = useCheckoutAvailability();
  if (!available) return <PriceOnly plan="TEAM" />;
  if (!available.team) return <NotSold>Not on sale yet</NotSold>;
  return <CheckoutButtons plan="TEAM" />;
}

/** A number of Team seats someone typed, within what the API accepts. */
function seatCount(text: string): number {
  const seats = Math.floor(Number(text));
  return seats >= 1 ? Math.min(seats, MAX_TEAM_SEATS) : 1;
}

function CheckoutButtons({
  plan,
  returnTo = null,
}: {
  plan: "PRO" | "TEAM";
  returnTo?: string | null;
}) {
  const { user, loading } = useAuth();
  const router = useRouter();
  /** What the visitor typed; until then, the suggested number. */
  const [typedSeats, setTypedSeats] = useState<string | null>(null);
  const [suggestedSeats, setSuggestedSeats] = useState(2);
  /**
   * Whether the account pays already, and so changes its plan on its account
   * page; a complimentary plan leaves it free to buy a higher one. Null until
   * that is known.
   */
  const [pays, setPays] = useState<boolean | null>(null);
  const [opening, setOpening] = useBusyUntilBack<BillingInterval>();
  const isTeam = plan === "TEAM";
  const name = planName(plan);
  const seatsText = typedSeats ?? String(suggestedSeats);
  const seats = seatCount(seatsText);

  const userId = user?.id;
  useEffect(() => {
    if (!isTeam || !userId) return;
    let current = true;
    api<BillingSummary>("/billing/me")
      .then((billing) => {
        if (!current) return;
        setSuggestedSeats(suggestedTeamSeats(billing));
        setPays(billing.subscription !== null);
      })
      // Without an answer the visitor types the number themselves, and the
      // checkout refuses an account that pays.
      .catch(() => {
        if (current) setPays(false);
      });
    return () => {
      current = false;
    };
  }, [isTeam, userId]);

  const choose = (interval: BillingInterval) => {
    const choice = { plan, interval, seats: isTeam ? seats : 1, returnTo };
    if (!user) {
      router.push(
        `/auth/signin?return_to=${encodeURIComponent(checkoutPath(choice))}`,
      );
      return;
    }
    setOpening(interval);
    openCheckout(choice);
  };

  const hasPlan = user?.plan === "PRO" || user?.plan === "TEAM";
  const ownPlanLink =
    user?.plan === plan
      ? "Your plan"
      : user?.plan === "TEAM"
        ? "See your plan"
        : hasPlan && pays
          ? "Move to Team"
          : null;
  if (ownPlanLink) {
    return (
      <Link href="/account#plan" className={cn(secondaryCta, "w-full")}>
        {ownPlanLink}
      </Link>
    );
  }
  const busy = loading || opening !== null || (hasPlan && pays === null);
  return (
    <div className="space-y-2">
      <StripeHints />
      {isTeam && (
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            Seats, counting yours
            <span className="block text-xs text-muted-foreground">
              {teamPrice(seats, "month")} or {teamPrice(seats, "year")}
            </span>
          </span>
          <input
            type="number"
            min={1}
            max={MAX_TEAM_SEATS}
            value={seatsText}
            onChange={(event) => setTypedSeats(event.target.value)}
            onBlur={() => setTypedSeats(String(seats))}
            className="h-9 w-20 rounded-md border bg-background px-2 text-right"
          />
        </label>
      )}
      <button
        type="button"
        className={cn(isTeam ? secondaryCta : primaryCta, "w-full")}
        disabled={busy}
        onClick={() => choose("month")}
      >
        {opening === "month" ? "Opening checkout..." : `Go ${name} monthly`}
      </button>
      <button
        type="button"
        className={cn(secondaryCta, "w-full")}
        disabled={busy}
        onClick={() => choose("year")}
      >
        {opening === "year" ? "Opening checkout..." : `Go ${name} yearly`}
      </button>
    </div>
  );
}
