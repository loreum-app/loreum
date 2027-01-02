"use client";

import { useEffect, useRef, useState } from "react";
// Loading this module starts loading Stripe's script, while the API is still
// preparing the checkout.
import { loadStripe } from "@stripe/stripe-js";
import { Button } from "@loreum/ui/button";
import { Skeleton } from "@loreum/ui/skeleton";
import { cn } from "@/lib/utils";

/** How long the form may take before the page says that something is wrong. */
const PATIENCE_MS = 12_000;
/**
 * Stripe's payment form for an open checkout, covered by a placeholder until
 * it can be used. Stripe has no event for that: its frame first has the fixed
 * height of a grey outline, and gets the form's own height once it has the
 * checkout's data. When that takes too long the page says so, and shows the
 * frame as it is, in case the form is there or still comes.
 */
export function PaymentForm({
  clientSecret,
  publishableKey,
  onPaid,
  onPayOnStripe,
  openingStripe,
}: {
  clientSecret: string;
  publishableKey: string;
  onPaid: () => void;
  onPayOnStripe: () => void;
  openingStripe: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState<"loading" | "ready" | "missing">("loading");
  const paid = useRef(onPaid);
  useEffect(() => {
    paid.current = onPaid;
  }, [onPaid]);

  useEffect(() => {
    const frameBox = box.current!;
    let gone = false;
    let close: (() => void) | null = null;
    const missing = () =>
      setForm((current) => (current === "ready" ? current : "missing"));
    const timer = window.setTimeout(missing, PATIENCE_MS);
    let outlineHeight = 0;
    const observer = new ResizeObserver(() => {
      const height = frameBox.offsetHeight;
      if (outlineHeight === 0) outlineHeight = height;
      else if (height !== 0 && height !== outlineHeight) setForm("ready");
    });
    observer.observe(frameBox);

    const open = async () => {
      const stripe = await loadStripe(publishableKey);
      if (gone || !stripe) return;
      const checkout = await stripe.createEmbeddedCheckoutPage({
        clientSecret,
        onComplete: () => paid.current(),
      });
      if (gone) {
        checkout.destroy();
        return;
      }
      close = () => checkout.destroy();
      checkout.mount(frameBox);
    };
    open().catch(() => {
      if (!gone) missing();
    });

    return () => {
      gone = true;
      window.clearTimeout(timer);
      observer.disconnect();
      close?.();
    };
  }, [clientSecret, publishableKey]);

  return (
    <div className="space-y-4">
      {form === "missing" && (
        <div role="alert" className="space-y-4 rounded-xl border bg-card p-6">
          <p>
            The payment form didn&apos;t load, probably because an ad blocker or
            a privacy setting such as Brave Shields stopped it. Nothing was
            charged.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => window.location.reload()}>Try again</Button>
            <Button
              variant="outline"
              disabled={openingStripe}
              onClick={onPayOnStripe}
            >
              {openingStripe ? "Opening..." : "Pay on Stripe's page"}
            </Button>
          </div>
        </div>
      )}
      <div className="grid *:[grid-area:1/1]">
        {form === "loading" && <PaymentFormSkeleton />}
        {/* Kept in place while it loads: Stripe measures it. */}
        <div
          className={cn(
            "self-start overflow-hidden rounded-xl bg-white",
            form === "loading" && "invisible",
            form === "ready" &&
              "border motion-safe:animate-in motion-safe:fade-in",
          )}
        >
          <div ref={box} />
        </div>
      </div>
      {form === "ready" && (
        <p className="text-sm text-muted-foreground">
          Trouble with the form?{" "}
          <button
            type="button"
            className="underline underline-offset-4 hover:text-foreground"
            disabled={openingStripe}
            onClick={onPayOnStripe}
          >
            Pay on Stripe&apos;s page
          </button>
        </p>
      )}
    </div>
  );
}

/** The form's outline, while it loads. */
export function PaymentFormSkeleton() {
  return (
    <div className="rounded-xl border bg-card p-6">
      <p role="status" className="text-sm text-muted-foreground">
        Loading the payment form...
      </p>
      <div
        aria-hidden
        className="mt-6 grid gap-10 md:grid-cols-2 *:space-y-4 motion-reduce:**:animate-none"
      >
        <div>
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-10 w-32" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
        </div>
        <div>
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      </div>
    </div>
  );
}
