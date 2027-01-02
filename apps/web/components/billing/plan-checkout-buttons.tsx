"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { BillingSummary } from "@loreum/types";
import { cn } from "@/lib/utils";
import { useBusyUntilBack } from "@/lib/use-busy-until-back";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import {
  startCheckout,
  suggestedTeamSeats,
  type BillingInterval,
} from "@/lib/billing";
import { MAX_TEAM_SEATS, teamPrice } from "@/lib/plans";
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

/**
 * The Pro card's buttons. A signed-out visitor signs in first and comes back
 * to the pricing page with the chosen interval in the address, and checkout
 * then starts by itself. While the server sells no plans they read "Coming
 * soon". With `returnTo`, a path on this site, Stripe sends the browser back
 * there after checkout; without it, to the account page. Use inside
 * CheckoutAvailability.
 */
export function ProCheckoutButtons({ returnTo }: { returnTo?: string } = {}) {
  const soon = <NotSold>Coming soon</NotSold>;
  if (!useCheckoutAvailability().checkout) return soon;
  return (
    <Suspense fallback={soon}>
      <CheckoutButtons plan="Pro" returnTo={returnTo} />
    </Suspense>
  );
}

/** The Team card's seat count and buttons, which work like Pro's. */
export function TeamCheckoutButtons() {
  const soon = <NotSold>Not on sale yet</NotSold>;
  if (!useCheckoutAvailability().team) return soon;
  return (
    <Suspense fallback={soon}>
      <CheckoutButtons plan="Team" />
    </Suspense>
  );
}

/** A number of Team seats someone typed, within what the API accepts. */
function seatCount(text: string | null): number {
  const seats = Math.floor(Number(text));
  return seats >= 1 ? Math.min(seats, MAX_TEAM_SEATS) : 1;
}

function CheckoutButtons({
  plan,
  returnTo,
}: {
  plan: "Pro" | "Team";
  returnTo?: string;
}) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  /** What the visitor typed; until then, the suggested number. */
  const [typedSeats, setTypedSeats] = useState<string | null>(null);
  const [suggestedSeats, setSuggestedSeats] = useState(2);
  const [starting, setStarting] = useBusyUntilBack<BillingInterval>();
  const [error, setError] = useState<string | null>(null);
  const resumed = useRef(false);
  const isTeam = plan === "Team";
  const seatsText = typedSeats ?? String(suggestedSeats);
  const seats = seatCount(seatsText);

  const userId = user?.id;
  useEffect(() => {
    if (!isTeam || !userId) return;
    let current = true;
    api<BillingSummary>("/billing/me")
      .then((billing) => {
        if (current) setSuggestedSeats(suggestedTeamSeats(billing));
      })
      // Without an answer the visitor types the number themselves.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [isTeam, userId]);

  const checkout = useCallback(
    async (interval: BillingInterval, teamSeats: number) => {
      setStarting(interval);
      setError(null);
      try {
        await startCheckout(interval, {
          ...(isTeam && { team: { seats: teamSeats } }),
          returnTo,
        });
      } catch (err) {
        setError(
          err instanceof ApiError ? err.message : "Couldn't start checkout.",
        );
        setStarting(null);
      }
    },
    [isTeam, returnTo, setStarting],
  );

  const choose = (interval: BillingInterval) => {
    if (user) return void checkout(interval, seats);
    const resumeAt = `/pricing?checkout=${interval}${isTeam ? `&plan=team&seats=${seats}` : ""}`;
    router.push(`/auth/signin?return_to=${encodeURIComponent(resumeAt)}`);
  };

  const resume = searchParams.get("checkout");
  const resumesThis = (searchParams.get("plan") === "team") === isTeam;
  const resumeSeats = seatCount(searchParams.get("seats"));
  useEffect(() => {
    if (resumed.current || loading || !user || !resumesThis) return;
    if (resume !== "month" && resume !== "year") return;
    resumed.current = true;
    router.replace("/pricing", { scroll: false });
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void checkout(resume, resumeSeats);
  }, [resume, resumesThis, resumeSeats, loading, user, router, checkout]);

  return (
    <div className="space-y-2">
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
        disabled={starting !== null}
        onClick={() => choose("month")}
      >
        {starting === "month" ? "Opening checkout..." : `Go ${plan} monthly`}
      </button>
      <button
        type="button"
        className={cn(secondaryCta, "w-full")}
        disabled={starting !== null}
        onClick={() => choose("year")}
      >
        {starting === "year" ? "Opening checkout..." : `Go ${plan} yearly`}
      </button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
