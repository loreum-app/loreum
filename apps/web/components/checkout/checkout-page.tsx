"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { CheckoutStart } from "@loreum/types";
import { ArrowLeft } from "lucide-react";
import { Button, buttonVariants } from "@loreum/ui/button";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { planName } from "@/lib/billing";
import {
  CHECKOUT_PATH,
  type CheckoutChoice,
  checkoutPath,
  choiceFrom,
  forgetCheckout,
  paidPath,
  rememberCheckout,
  startCheckout,
} from "@/lib/checkout";
import { planPrice } from "@/lib/plans";
import { safeReturnTo } from "@/lib/return-to";
import { useBusyUntilBack } from "@/lib/use-busy-until-back";
import { PageContainer } from "@/components/page-container";
import { SessionLoading } from "@/components/session-loading";
import { CheckoutResultLoading, CheckoutResultView } from "./checkout-result";
import { PaymentForm, PaymentFormSkeleton } from "./payment-form";

/**
 * Buys a plan: the choice and the page to go back to are in the address (see
 * checkoutPath), and the payment form is Stripe's, in a frame. With
 * ?session_id, which the address gets once it is paid, the page shows the new
 * plan instead. Links away from here load a new document (see
 * useLinksLoadDocuments), so the next page has the usual
 * Content-Security-Policy again.
 */
export function CheckoutPage() {
  const { user, loading } = useAuth();
  const params = useSearchParams();
  const [paid, setPaid] = useState<string | null>(null);
  const sessionId = paid ?? params.get("session_id");
  const choice = choiceFrom(params);
  const returnTo = safeReturnTo(params.get("return_to"));
  const reloading = useOwnDocument();
  useLinksLoadDocuments();

  const signedOut = !loading && !user;
  const here = `${CHECKOUT_PATH}?${params}`;
  useEffect(() => {
    // As a new document, so the sign-in page doesn't keep this page's policy.
    if (signedOut)
      window.location.replace(
        `/auth/signin?return_to=${encodeURIComponent(here)}`,
      );
  }, [signedOut, here]);

  if (loading || !user || reloading) {
    return (
      <SessionLoading>
        <PageContainer>
          {sessionId ? <CheckoutResultLoading /> : <PaymentFormSkeleton />}
        </PageContainer>
      </SessionLoading>
    );
  }
  if (sessionId) {
    return (
      <PageContainer width="narrow">
        <CheckoutResultView
          sessionId={sessionId}
          paid={paid !== null || params.get("paid") === "1"}
          returnTo={returnTo}
        />
      </PageContainer>
    );
  }
  if (!choice) {
    return (
      <PageContainer width="narrow">
        <h1>Choose a plan first</h1>
        <p className="mt-3 text-muted-foreground">
          This link doesn&apos;t say which plan you want.
        </p>
        <a href="/pricing" className={buttonVariants({ className: "mt-6" })}>
          See the plans
        </a>
      </PageContainer>
    );
  }
  return (
    <PageContainer>
      <Checkout
        key={checkoutPath(choice)}
        choice={choice}
        onPaid={(id) => {
          forgetCheckout();
          // So that a reload shows the plan and doesn't start another checkout.
          window.history.replaceState(null, "", paidPath(id, returnTo));
          setPaid(id);
        }}
      />
    </PageContainer>
  );
}

/**
 * True while the page loads again because the app came here without loading a
 * document: the policy of the page before doesn't let Stripe's form in.
 */
function useOwnDocument(): boolean {
  const [foreign] = useState(() => {
    if (typeof window === "undefined") return false;
    const [entry] = performance.getEntriesByType?.("navigation") ?? [];
    return (
      entry !== undefined &&
      /^https?:/.test(entry.name) &&
      new URL(entry.name).pathname !== CHECKOUT_PATH
    );
  });
  useEffect(() => {
    if (foreign) window.location.reload();
  }, [foreign]);
  return foreign;
}

/**
 * While mounted, has the browser follow every link to this site, those in the
 * header, footer, and account menu included: next/link would keep the document,
 * and its policy, on the next page. The window gets a click before React does,
 * so next/link never sees it. Links that open a tab are left alone.
 */
function useLinksLoadDocuments(): void {
  useEffect(() => {
    const follow = (event: MouseEvent) => {
      const link = event.target instanceof Element && event.target.closest("a");
      if (link && link.origin === window.location.origin && !link.target)
        event.stopPropagation();
    };
    window.addEventListener("click", follow, { capture: true });
    return () => window.removeEventListener("click", follow, { capture: true });
  }, []);
}

/** What to say when the API didn't start a checkout. */
function failure(error: unknown, unreachable: string) {
  return error instanceof ApiError
    ? { message: error.message, final: error.status === 409 }
    : { message: unreachable, final: false };
}

function Checkout({
  choice,
  onPaid,
}: {
  choice: CheckoutChoice;
  onPaid: (sessionId: string) => void;
}) {
  const [checkout, setCheckout] = useState<CheckoutStart | null>(null);
  const [error, setError] = useState<{
    message: string;
    /** Trying again gets the same answer, as for an account that pays. */
    final: boolean;
  } | null>(null);
  const [leaving, setLeaving] = useBusyUntilBack<"stripe" | "here">();
  // The choice is fixed: the page mounts this again for another one.
  const [chosen] = useState(choice);

  const start = useCallback(
    (replace?: boolean) =>
      startCheckout(chosen, { page: "here", replace }).then(
        (started) => {
          rememberCheckout(started.sessionId, chosen);
          setError(null);
          setCheckout(started);
        },
        (err: unknown) =>
          setError(
            failure(
              err,
              "Couldn't reach Loreum. Check your connection and try again.",
            ),
          ),
      ),
    [chosen],
  );
  useEffect(() => {
    void start();
    // Kept by the browser while its owner was on Stripe's page, which ended
    // the checkout of the form here.
    const back = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setCheckout(null);
      void start();
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, [start]);

  const payOnStripe = async () => {
    setLeaving("stripe");
    try {
      const started = await startCheckout(chosen, { page: "stripe" });
      rememberCheckout(started.sessionId, chosen);
      window.location.assign(started.url!);
    } catch (err) {
      setError(failure(err, "Couldn't open Stripe's page."));
      setLeaving(null);
    }
  };

  const payHere = async () => {
    setLeaving("here");
    await start(true);
    setLeaving(null);
  };

  const plan = planName(choice.plan);
  return (
    <div className="space-y-6">
      <header>
        <a
          href={choice.returnTo ?? "/pricing"}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-4" />
          Back
        </a>
        <h1 className="mt-4">Get {plan}</h1>
        <p className="mt-1 text-muted-foreground">
          {choice.plan === "TEAM" &&
            `${choice.seats} ${choice.seats === 1 ? "seat" : "seats"}, `}
          {planPrice({ ...choice, blocks: 0 })}, plus tax
        </p>
      </header>

      {error ? (
        <div role="alert" className="space-y-4 rounded-xl border bg-card p-6">
          <p>{error.message}</p>
          <div className="flex flex-wrap gap-3">
            {!error.final && (
              <Button onClick={() => window.location.reload()}>
                Try again
              </Button>
            )}
            <a
              href="/account#plan"
              className={buttonVariants({ variant: "outline" })}
            >
              See your plan
            </a>
          </div>
        </div>
      ) : !checkout ? (
        <PaymentFormSkeleton />
      ) : checkout.url ? (
        <div className="space-y-4 rounded-xl border bg-card p-6">
          <p>
            Nothing has been charged. You can pay on Stripe&apos;s page, and you
            come back here afterwards.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button disabled={leaving !== null} onClick={payOnStripe}>
              {leaving === "stripe" ? "Opening..." : "Pay on Stripe's page"}
            </Button>
            {checkout.publishableKey && (
              <Button
                variant="outline"
                disabled={leaving !== null}
                onClick={payHere}
              >
                {leaving === "here" ? "Loading..." : "Pay here instead"}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <PaymentForm
          clientSecret={checkout.clientSecret!}
          publishableKey={checkout.publishableKey!}
          onPaid={() => onPaid(checkout.sessionId)}
          onPayOnStripe={payOnStripe}
          openingStripe={leaving === "stripe"}
        />
      )}
    </div>
  );
}
