"use client";

import { Check, TriangleAlert } from "lucide-react";
import type { BillingSummary } from "@loreum/types";
import { cn } from "@/lib/utils";
import { planName } from "@/lib/billing";
import {
  joiningNote,
  planFacts,
  PRICES_TAX_NOTE,
  type PlanFacts,
} from "@/lib/plans";
import { CheckoutAvailability } from "@/components/billing/checkout-availability";
import { UnfinishedCheckout } from "@/components/checkout/unfinished-checkout";
import { ProCheckoutButtons } from "@/components/billing/plan-checkout-buttons";

/** Whether the account's plan allows no more new worlds. */
export function atWorldLimit(billing: BillingSummary | null): boolean {
  const allowance = billing?.worldAllowance;
  return allowance != null && allowance.used >= allowance.limit;
}

/**
 * The new-world page's plan section. It says what the account's plan allows,
 * and offers Pro beside Free, with checkout returning to `returnTo`.
 * `confirming` is set while the page waits for a finished checkout to reach
 * the account.
 */
export function PlanStep({
  billing,
  returnTo,
  confirming,
}: {
  billing: BillingSummary;
  returnTo: string;
  confirming: "waiting" | "slow" | null;
}) {
  const unlimited = billing.billingEnabled && billing.worldAllowance === null;
  if (unlimited) {
    return (
      <p className="text-sm text-muted-foreground">
        Your {planName(billing.plan)} plan includes unlimited worlds.
      </p>
    );
  }

  const full = atWorldLimit(billing);
  return (
    <div className="space-y-6">
      <UnfinishedCheckout />
      <PlanIntro billing={billing} full={full} confirming={confirming} />
      <div className="grid gap-4 md:grid-cols-2">
        <PlanCard plan={planFacts("FREE")} current={billing.plan === "FREE"} />
        <PlanCard plan={planFacts("PRO")} current={billing.plan === "PRO"}>
          <CheckoutAvailability>
            <ProCheckoutButtons returnTo={returnTo} />
          </CheckoutAvailability>
        </PlanCard>
      </div>
      <div className="space-y-1 text-xs text-muted-foreground">
        <p>{joiningNote(billing.teamAvailable)}</p>
        <p>{PRICES_TAX_NOTE}</p>
      </div>
    </div>
  );
}

function PlanIntro({
  billing,
  full,
  confirming,
}: {
  billing: BillingSummary;
  full: boolean;
  confirming: "waiting" | "slow" | null;
}) {
  if (confirming) {
    return (
      <p role="status" className="text-sm">
        {confirming === "waiting"
          ? "Thanks for upgrading. Your Pro plan is being confirmed, which usually takes a few seconds."
          : "Your payment is taking longer than usual to confirm. Refresh this page in a minute; what you entered is kept."}
      </p>
    );
  }
  if (!billing.billingEnabled) {
    const freeWorlds = billing.planLimits.maxProjects;
    return (
      <p className="text-sm leading-relaxed text-muted-foreground">
        Billing hasn&apos;t started yet, so during early access you can create
        as many worlds as you like, and they stay editable on every plan after
        billing starts.
        {freeWorlds !== null &&
          ` Once it starts, Free includes ${freeWorlds === 1 ? "1 new world" : `${freeWorlds} new worlds`} and Pro includes unlimited worlds.`}
      </p>
    );
  }
  const allowance = billing.worldAllowance;
  if (full && allowance) {
    return (
      <div
        role="alert"
        className="flex gap-3 rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm"
      >
        <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
        <p>
          Your {planName(billing.plan)} plan includes{" "}
          {allowance.limit === 1 ? "1 world" : `${allowance.limit} worlds`}, and
          you have already created {allowance.limit === 1 ? "it" : "them"}.
          Choose Pro to create this world. What you entered on this page is kept
          while you check out.
        </p>
      </div>
    );
  }
  const plan = planName(billing.plan);
  return (
    <p className="text-sm leading-relaxed text-muted-foreground">
      {allowance && allowance.limit > 1
        ? `This world will be ${allowance.used + 1} of the ${allowance.limit} worlds your ${plan} plan includes.`
        : `This world will be the one world your ${plan} plan includes.`}{" "}
      Pro includes unlimited worlds if you want more later.
    </p>
  );
}

function PlanCard({
  plan,
  current,
  children,
}: {
  plan: PlanFacts;
  current: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-col rounded-xl border bg-card p-5",
        plan.key === "PRO" && "border-primary/60",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-lg tracking-[-0.02em]">{plan.name}</h3>
        {current && (
          <span className="eyebrow rounded-full border px-2 py-0.5 text-muted-foreground">
            Your plan
          </span>
        )}
      </div>
      <p className="mt-2 flex items-baseline gap-1">
        <span className="font-display text-2xl font-semibold tracking-[-0.03em]">
          {plan.price}
        </span>
        <span className="text-sm text-muted-foreground">{plan.period}</span>
      </p>
      {plan.yearly && (
        <p className="text-sm text-muted-foreground">{plan.yearly}</p>
      )}
      <p className="mt-2 text-sm text-muted-foreground">{plan.description}</p>
      <ul className="mt-4 flex-1 space-y-1.5 border-t pt-4">
        {plan.features.map((feature) => (
          <li key={feature} className="flex items-start gap-2 text-sm">
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-signal" />
            <span className="text-muted-foreground">{feature}</span>
          </li>
        ))}
      </ul>
      {children && <div className="mt-5">{children}</div>}
    </div>
  );
}
