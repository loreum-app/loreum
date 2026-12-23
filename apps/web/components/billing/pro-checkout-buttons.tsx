"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { BillingAvailability } from "@loreum/types";
import { cn } from "@/lib/utils";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { startCheckout, type BillingInterval } from "@/lib/billing";
import { primaryCta, secondaryCta } from "@/components/landing/cta-styles";

const comingSoon = (
  <span
    aria-disabled
    className={cn(secondaryCta, "w-full cursor-not-allowed opacity-60")}
  >
    Coming soon
  </span>
);

/**
 * The Pro card's buttons. A signed-out visitor signs in first and comes back
 * to the pricing page with the chosen interval in the address, and checkout
 * then starts by itself. While the server sells no plans they read "Coming
 * soon". With `returnTo`, a path on this site, Stripe sends the browser back
 * there after checkout; without it, to the account page.
 */
export function ProCheckoutButtons({ returnTo }: { returnTo?: string } = {}) {
  return (
    <Suspense fallback={comingSoon}>
      <ProCheckoutButtonsInner returnTo={returnTo} />
    </Suspense>
  );
}

function ProCheckoutButtonsInner({ returnTo }: { returnTo?: string }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [starting, setStarting] = useState<BillingInterval | null>(null);
  const [error, setError] = useState<string | null>(null);
  const resumed = useRef(false);

  useEffect(() => {
    api<BillingAvailability>("/billing/availability")
      .then((availability) => setAvailable(availability.checkout))
      .catch(() => setAvailable(false));
  }, []);

  const start = useCallback(
    async (interval: BillingInterval) => {
      if (!user) {
        router.push(
          `/auth/signin?return_to=${encodeURIComponent(`/pricing?checkout=${interval}`)}`,
        );
        return;
      }
      setStarting(interval);
      setError(null);
      try {
        await startCheckout(interval, returnTo);
      } catch (err) {
        setError(
          err instanceof ApiError ? err.message : "Couldn't start checkout.",
        );
        setStarting(null);
      }
    },
    [user, router, returnTo],
  );

  const resume = searchParams.get("checkout");
  useEffect(() => {
    if (resumed.current || loading || !user || available !== true) return;
    if (resume !== "month" && resume !== "year") return;
    resumed.current = true;
    router.replace("/pricing", { scroll: false });
    startCheckout(resume).catch((err: unknown) =>
      setError(
        err instanceof ApiError ? err.message : "Couldn't start checkout.",
      ),
    );
  }, [resume, loading, user, available, router]);

  if (available !== true) return comingSoon;
  return (
    <div className="space-y-2">
      <button
        type="button"
        className={cn(primaryCta, "w-full")}
        disabled={starting !== null}
        onClick={() => void start("month")}
      >
        {starting === "month" ? "Opening checkout..." : "Go Pro monthly"}
      </button>
      <button
        type="button"
        className={cn(secondaryCta, "w-full")}
        disabled={starting !== null}
        onClick={() => void start("year")}
      >
        {starting === "year" ? "Opening checkout..." : "Go Pro yearly"}
      </button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
