"use client";

import { useEffect, useState } from "react";
import type { CheckoutResult } from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { ApiError } from "@/lib/api";
import { planName } from "@/lib/billing";
import {
  confirmCheckout,
  forgetCheckout,
  unfinishedCheckout,
} from "@/lib/checkout";
import { announcePlan } from "@/lib/plan-news";
import { cn } from "@/lib/utils";

/**
 * For someone who left the checkout: says whether they paid, and leads back
 * to the same checkout when they didn't. Empty when this browser knows of no
 * unfinished checkout. It asks the API, because the payment may have gone
 * through just before they left.
 */
export function UnfinishedCheckout({ className }: { className?: string }) {
  const [left, setLeft] = useState<{
    path: string;
    result: CheckoutResult;
  } | null>(null);

  useEffect(() => {
    let gone = false;
    const look = () => {
      const unfinished = unfinishedCheckout();
      if (!unfinished) {
        setLeft(null);
        return;
      }
      confirmCheckout(unfinished.sessionId).then(
        (result) => {
          if (gone) return;
          if (result.status !== "open" && result.status !== "pending")
            forgetCheckout();
          if (result.status === "active") announcePlan();
          setLeft({ path: unfinished.path, result });
        },
        (error: unknown) => {
          // Someone else uses this browser now. Anything else may pass.
          if (error instanceof ApiError && error.status === 404)
            forgetCheckout();
        },
      );
    };
    look();
    // Back from the checkout, the browser may show this page as it was left.
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) look();
    };
    window.addEventListener("pageshow", shown);
    return () => {
      gone = true;
      window.removeEventListener("pageshow", shown);
    };
  }, []);

  if (!left || left.result.status === "ended") return null;
  const { status, plan } = left.result;
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-signal/60 bg-signal/5 p-4 text-sm",
        className,
      )}
    >
      <p>
        {status === "active"
          ? `Your payment went through. You're on ${planName(plan)}.`
          : status === "pending"
            ? "Your payment is still on its way. Your plan starts once it arrives."
            : status === "open"
              ? "You left before paying, so nothing was charged."
              : status === "refunded"
                ? "We refunded your second payment, and your plan stays the same."
                : "Your checkout timed out, and nothing was charged."}
      </p>
      <div className="flex gap-2">
        {status === "open" && (
          <a href={left.path} className={buttonVariants({ size: "sm" })}>
            Continue
          </a>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            if (status === "open") forgetCheckout();
            setLeft(null);
          }}
        >
          Dismiss
        </Button>
      </div>
    </div>
  );
}
