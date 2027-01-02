"use client";

import { useEffect, useRef, useState } from "react";
import type { CheckoutResult } from "@loreum/types";
import { Check } from "lucide-react";
import { Button, buttonVariants } from "@loreum/ui/button";
import { ApiError } from "@/lib/api";
import { planName } from "@/lib/billing";
import { confirmCheckout, forgetCheckout } from "@/lib/checkout";
import { announcePlan } from "@/lib/plan-news";
import { SignalFrame } from "@/components/signal-panel";

/** How often, and how many times, to ask for a payment still on its way. */
const ASK_AGAIN_MS = 2_000;
const ASKS = 15;

type Outcome = CheckoutResult | "unknown" | "slow" | null;

/**
 * Asks what became of a checkout until there is an answer, for half a minute
 * at most: then "slow". "unknown" is a checkout this account didn't start.
 * After the form said it is `paid`, Stripe can still give the checkout as
 * open for a moment, and that is no answer yet.
 */
function useCheckoutResult(sessionId: string, paid: boolean): Outcome {
  const [outcome, setOutcome] = useState<Outcome>(null);
  useEffect(() => {
    let gone = false;
    let timer: number | undefined;
    const ask = async (left: number) => {
      let answer: Outcome = null;
      try {
        const result = await confirmCheckout(sessionId);
        const onItsWay =
          result.status === "pending" || (paid && result.status === "open");
        if (!onItsWay) answer = result;
      } catch (error) {
        // Any other failure may pass, such as a busy API.
        if (
          error instanceof ApiError &&
          (error.status === 400 || error.status === 404)
        )
          answer = "unknown";
      }
      if (gone) return;
      if (answer === null && left > 1) {
        timer = window.setTimeout(() => void ask(left - 1), ASK_AGAIN_MS);
        return;
      }
      if (typeof answer === "object" && answer?.status === "active") {
        forgetCheckout();
        announcePlan();
      }
      setOutcome(answer ?? "slow");
    };
    void ask(ASKS);
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [sessionId, paid]);
  return outcome;
}

/** Where the button back leads after paying, and what it says. */
function wayBack(returnTo: string | null): { href: string; label: string } {
  if (!returnTo) return { href: "/projects", label: "Go to your worlds" };
  if (returnTo.startsWith("/projects/new"))
    return { href: returnTo, label: "Back to your new world" };
  if (/^\/projects\/[^/]+\/members/.test(returnTo))
    return { href: returnTo, label: "Back to your members" };
  if (returnTo.startsWith("/account"))
    return { href: returnTo, label: "Back to your account" };
  return { href: returnTo, label: "Back to where you were" };
}

/** What the plan lets its owner do now, in a line. */
function nextStep({ plan, seats }: CheckoutResult): string {
  if (plan !== "TEAM")
    return "Make as many worlds as you like, with 10 GB of room for your art.";
  return seats > 1
    ? `Invite your co-authors. You have ${seats} seats, and one of them is yours.`
    : "You can add a seat for each co-author on your account page.";
}

/** What became of the payment: the new plan, or why there is none. */
export function CheckoutResultView({
  sessionId,
  paid,
  returnTo,
}: {
  sessionId: string;
  /** The payment form said so, rather than Stripe's page sending them here. */
  paid: boolean;
  returnTo: string | null;
}) {
  const outcome = useCheckoutResult(sessionId, paid);
  const back = wayBack(returnTo);
  if (outcome === null) return <CheckoutResultLoading />;
  if (outcome === "slow") {
    return (
      <Note
        title="Your plan isn't here yet"
        text="Stripe is taking longer than usual. You don't need to pay again. Your plan starts as soon as we hear from them."
      >
        <Button onClick={() => window.location.reload()}>Check again</Button>
        <a
          href="/account#plan"
          className={buttonVariants({ variant: "outline" })}
        >
          See your plan
        </a>
      </Note>
    );
  }
  if (outcome !== "unknown" && outcome.status === "refunded") {
    return (
      <Note
        title={`You're already on ${planName(outcome.plan)}`}
        text="We refunded this second payment, and your plan stays the same."
      >
        <a href="/account#plan" className={buttonVariants()}>
          See your plan
        </a>
      </Note>
    );
  }
  if (outcome === "unknown" || outcome.status === "ended") {
    return (
      <Note
        title={
          outcome === "unknown"
            ? "We can't find this checkout"
            : "This plan has ended"
        }
        text="Your account page shows the plan you have now."
      >
        <a href="/account#plan" className={buttonVariants()}>
          See your plan
        </a>
      </Note>
    );
  }
  if (outcome.status !== "active") {
    return (
      <Note
        title="You haven't paid yet"
        text="Nothing was charged. You can choose a plan whenever you like."
      >
        <a href="/pricing" className={buttonVariants()}>
          See the plans
        </a>
      </Note>
    );
  }
  return <Welcome result={outcome} back={back} />;
}

export function CheckoutResultLoading() {
  return (
    <div role="status" className="py-16 text-center">
      <h1>One moment</h1>
      <p className="mt-3 text-muted-foreground">
        We&apos;re checking your payment.
      </p>
    </div>
  );
}

function Note({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children: React.ReactNode;
}) {
  return (
    <div role="status" className="mx-auto max-w-md py-16 text-center">
      <h1>{title}</h1>
      <p className="mt-3 text-muted-foreground">{text}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">{children}</div>
    </div>
  );
}

function Welcome({
  result,
  back,
}: {
  result: CheckoutResult;
  back: { href: string; label: string };
}) {
  const title = useRef<HTMLHeadingElement>(null);
  // The form that had the focus is gone.
  useEffect(() => title.current?.focus(), []);
  return (
    <div className="mx-auto max-w-lg py-10 sm:py-16">
      <SignalFrame className="px-6 py-12 text-center sm:px-10">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
        >
          <div className="absolute left-1/2 top-0 size-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-signal opacity-20 blur-3xl" />
        </div>
        <div aria-hidden className="relative mx-auto size-16">
          <span className="absolute inset-0 rounded-full border-2 border-signal opacity-0 motion-safe:animate-[ping_1.2s_cubic-bezier(0,0,0.2,1)_2]" />
          <span className="relative flex size-16 items-center justify-center rounded-full bg-signal text-background motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-500">
            <Check className="size-8" strokeWidth={2.5} />
          </span>
        </div>
        <h1
          ref={title}
          tabIndex={-1}
          className="animate-rise relative mt-6 text-4xl tracking-[-0.03em] outline-none"
        >
          You&apos;re on {planName(result.plan)}
        </h1>
        <p className="animate-rise relative mt-3 text-lg text-muted-foreground">
          Thank you. {nextStep(result)}
        </p>
        <div className="relative mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <a href={back.href} className={buttonVariants({ size: "lg" })}>
            {back.label}
          </a>
          {!back.href.startsWith("/account") && (
            <a
              href="/account#plan"
              className={buttonVariants({ size: "lg", variant: "outline" })}
            >
              See your plan
            </a>
          )}
        </div>
      </SignalFrame>
    </div>
  );
}
