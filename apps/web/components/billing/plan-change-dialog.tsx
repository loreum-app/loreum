"use client";

import { useEffect, useRef, useState } from "react";
import type { ChangeQuote, PaidPlan, PlanChange } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { ApiError } from "@/lib/api";
import {
  changePlan,
  formatBillingDate,
  formatCents,
  isQuoteOutdated,
  previewChange,
  type ShowBilling,
} from "@/lib/billing";
import { planPrice } from "@/lib/plans";

/** The plan that a change makes of `shown`. */
function planAfter(change: PlanChange, shown: PaidPlan): PaidPlan {
  switch (change.change) {
    case "seats":
      return { ...shown, seats: change.seats };
    case "storage":
      return { ...shown, blocks: change.blocks };
    case "team":
      return { ...shown, plan: "TEAM", seats: change.seats };
    case "pro":
      return { ...shown, plan: "PRO", seats: 1 };
    case "interval":
      return { ...shown, interval: change.interval };
  }
}

/**
 * Confirms a change to a paid plan. It shows the plan's price before and
 * after, and what Stripe charges or credits now, and it makes the change at
 * exactly that price. When the plan or the price is another by then, nothing
 * is charged and the owner decides again from the current one.
 */
export function PlanChangeDialog({
  title,
  confirmLabel,
  change,
  shown,
  blocked = null,
  onChange,
  onOpenChange,
  children,
}: {
  title: string;
  confirmLabel: string;
  change: PlanChange;
  /** The plan the page shows. */
  shown: PaidPlan;
  /** Why the plan that the page shows can't change like this, if it can't. */
  blocked?: string | null;
  onChange: ShowBilling;
  onOpenChange: (open: boolean) => void;
  children?: React.ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const [priced, setPriced] = useState<{
    request: string;
    quote: ChangeQuote | null;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latestOnChange = useRef(onChange);
  useEffect(() => {
    latestOnChange.current = onChange;
  });
  const request = blocked ? null : JSON.stringify({ change, shown, attempt });
  useEffect(() => {
    if (!request) return;
    const asked = JSON.parse(request) as {
      change: PlanChange;
      shown: PaidPlan;
    };
    let current = true;
    previewChange(asked.change, asked.shown, (billing, refusal) => {
      if (current) return latestOnChange.current(billing, refusal);
    })
      .then((quote) => {
        if (current) setPriced({ request, quote });
      })
      .catch((err: unknown) => {
        if (current) setPriced({ request, quote: null });
        // Said too when the page shows another plan by now, which is priced
        // next.
        setError(
          err instanceof ApiError ? err.message : "Couldn't get the price.",
        );
      });
    return () => {
      current = false;
    };
  }, [request]);

  const loading = request !== null && priced?.request !== request;
  const quote =
    request !== null && priced?.request === request ? priced.quote : null;

  const confirm = async () => {
    if (!quote) return;
    setSaving(true);
    setError(null);
    try {
      await changePlan(change, shown, quote, onChange);
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't change your plan.",
      );
      if (isQuoteOutdated(err)) setAttempt((n) => n + 1);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          {blocked ? (
            <p>{blocked}</p>
          ) : (
            <>
              <p>
                Your plan goes from {planPrice(shown)} to{" "}
                {planPrice(planAfter(change, shown))}, plus tax.
              </p>
              {children}
            </>
          )}
          {loading && (
            <p role="status" className="text-muted-foreground">
              Working out the price...
            </p>
          )}
          {quote && <ChangeCost quote={quote} />}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          {!blocked && (
            <Button
              type="button"
              disabled={saving || !quote}
              onClick={() => void confirm()}
            >
              {saving ? "Saving..." : confirmLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What the change costs or gives back now, and when the plan renews. */
function ChangeCost({ quote }: { quote: ChangeQuote }) {
  const { dueNow, tax, creditUsed, credit, renewsAt } = quote;
  let cost: React.ReactNode;
  if (dueNow > 0) {
    cost = (
      <>
        You pay <b className="font-semibold">{formatCents(dueNow)}</b> now
        {tax > 0 && `, including ${formatCents(tax)} tax`}.
      </>
    );
  } else if (credit > 0) {
    cost = (
      <>
        You get <b className="font-semibold">{formatCents(credit)}</b> credit
        for your next payments.
      </>
    );
  } else if (!renewsAt) {
    cost = "Your plan is set to end, so you get no credit.";
  } else {
    cost = "You pay nothing now.";
  }
  return (
    <div className="space-y-1 rounded-lg border bg-muted/40 p-3">
      <p>{cost}</p>
      {creditUsed > 0 && (
        <p>This uses {formatCents(creditUsed)} of your credit.</p>
      )}
      {renewsAt && (
        <p className="text-muted-foreground">
          Your plan renews on {formatBillingDate(renewsAt)}.
        </p>
      )}
    </div>
  );
}
