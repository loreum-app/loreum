"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type {
  BillingSummary,
  ImageStorageUsage,
  HistoryCut,
  MemberLimitNotice,
  OverLimitNotice,
  PaidPlan,
  PaidSubscription,
} from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { api, ApiError } from "@/lib/api";
import { formatBytes } from "@/lib/images";
import {
  formatBillingDate,
  formatCents,
  openBillingPortal,
  openPayment,
  paidPlanOf,
  planName,
  type ShowBilling,
  suggestedTeamSeats,
} from "@/lib/billing";
import { roleLabel } from "@/lib/members";
import { MAX_TEAM_SEATS, teamPrice } from "@/lib/plans";
import { useBusyUntilBack } from "@/lib/use-busy-until-back";
import { useCheckoutConfirmation } from "@/lib/use-checkout-confirmation";
import { SignalPanel } from "@/components/signal-panel";
import { historyCutText } from "./plan-limit-banners";
import { PlanChangeDialog } from "./plan-change-dialog";
import { SeatControls } from "./seat-controls";

/**
 * The account page's plan section: the plan and its renewal, Team seats or
 * the move from Pro to Team, image storage
 * and add-on blocks, the button to Stripe's billing portal, and the notices
 * for an account with more worlds or members than its plan allows.
 */
export function BillingPanel({
  billing,
  onChange,
  checkoutReturned,
}: {
  billing: BillingSummary | null;
  onChange: (billing: BillingSummary) => void;
  /** The owner just came back from a Stripe Checkout. */
  checkoutReturned: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useBusyUntilBack<"portal">();
  const subscription = billing?.subscription;
  const paidPlan = paidPlanOf(subscription ?? null);
  const awaitingPlan =
    checkoutReturned &&
    billing?.billingEnabled === true &&
    !billing.subscription;
  const confirming = useCheckoutConfirmation(awaitingPlan, () =>
    api<BillingSummary>("/billing/me").then(onChange),
  );

  const manage = async () => {
    setOpening("portal");
    setError(null);
    try {
      await openBillingPortal();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't open billing.",
      );
      setOpening(null);
    }
  };

  // After a refusal, the control that asked is gone when the account turns
  // out to be on another plan, so the panel says why.
  const showPlan: ShowBilling = (next, refusal) => {
    const samePlan = next.subscription?.plan === billing?.subscription?.plan;
    setError(refusal !== undefined && !samePlan ? refusal : null);
    onChange(next);
  };

  return (
    <div id="plan" className="scroll-mt-20 space-y-6">
      {billing?.overLimit && (
        <OverLimitPanel notice={billing.overLimit} onChange={onChange} />
      )}
      {billing?.membersOverLimit && (
        <MembersOverLimitPanel notice={billing.membersOverLimit} />
      )}
      {billing?.historyCut && <HistoryCutPanel cut={billing.historyCut} />}
      <SignalPanel label="Plan">
        <div className="p-6">
          {billing ? (
            <>
              <p className="font-display text-2xl font-semibold tracking-[-0.03em]">
                {planName(billing.plan)}
                {billing.complimentary ? (
                  <>
                    {" "}
                    <span className="text-sm font-normal text-muted-foreground">
                      (complimentary)
                    </span>
                  </>
                ) : (
                  billing.subscription?.billingInterval && (
                    <span className="ml-2 text-sm font-normal text-muted-foreground">
                      {billing.subscription.billingInterval === "year"
                        ? "yearly"
                        : "monthly"}
                    </span>
                  )
                )}
              </p>
              {checkoutReturned && (confirming || subscription) && (
                <p role="status" className="mt-2 text-sm leading-relaxed">
                  {confirming === "waiting"
                    ? "Thanks for subscribing. Your new plan shows here in a moment."
                    : confirming === "slow"
                      ? "Your new plan isn't here yet. Reload this page in a minute."
                      : `Thanks for subscribing. You're on ${planName(billing.plan)} now.`}
                </p>
              )}
              {subscription && (
                <UnfinishedPayment
                  subscription={subscription}
                  onChange={onChange}
                />
              )}
              <PlanDescription billing={billing} onChange={onChange} />
              <TeamSeats billing={billing} onChange={showPlan} />
              <ImageStorageMeter usage={billing.imageStorage} />
              {paidPlan && billing.planLimits.addonBlockBytes && (
                <StorageAddon
                  plan={paidPlan}
                  blockBytes={billing.planLimits.addonBlockBytes}
                  onChange={onChange}
                />
              )}
              {billing.billingEnabled && (
                <div className="mt-5 flex flex-wrap gap-3 border-t pt-4">
                  {billing.canManageBilling && (
                    <Button
                      variant="outline"
                      disabled={opening !== null}
                      onClick={manage}
                    >
                      {opening ? "Opening..." : "Manage billing"}
                    </Button>
                  )}
                  {!subscription && !confirming && canBuyMore(billing) && (
                    <Link href="/pricing" className={buttonVariants()}>
                      {billing.complimentary ? "See Team" : "See Pro"}
                    </Link>
                  )}
                </div>
              )}
              {error && (
                <p role="alert" className="mt-3 text-sm text-destructive">
                  {error}
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Loading...</p>
          )}
        </div>
      </SignalPanel>
    </div>
  );
}

/** Whether an account that pays for nothing can buy a higher plan. */
function canBuyMore({ complimentary, teamAvailable }: BillingSummary): boolean {
  return !complimentary || (complimentary.plan === "PRO" && teamAvailable);
}

/**
 * A payment the owner still has to make, with the button to Stripe's page for
 * it: a failed renewal, or the payment a plan change waits for. Stripe's page
 * doesn't lead back, so the plan is read again when the owner returns.
 */
function UnfinishedPayment({
  subscription,
  onChange,
}: {
  subscription: PaidSubscription;
  onChange: (billing: BillingSummary) => void;
}) {
  const [opening, setOpening] = useBusyUntilBack<"payment">();
  const [error, setError] = useState<string | null>(null);
  const pastDue = subscription.status === "PAST_DUE";
  const owes = pastDue || subscription.changePayBy !== null;

  useEffect(() => {
    if (!owes) return;
    const refresh = () => {
      // A failed read leaves the page as it is; the button still works.
      api<BillingSummary>("/billing/me")
        .then(onChange)
        .catch(() => {});
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [owes, onChange]);

  if (!owes) return null;

  const pay = async () => {
    setOpening("payment");
    setError(null);
    try {
      await openPayment(onChange);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't open the payment.",
      );
      setOpening(null);
    }
  };

  return (
    <div
      role="alert"
      className="mt-4 space-y-3 rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm"
    >
      <p>
        {pastDue
          ? `Your last payment didn't go through. Pay it to keep ${planName(subscription.plan)}.`
          : waitingChange(subscription)}
      </p>
      <Button size="sm" disabled={opening !== null} onClick={pay}>
        {opening ? "Opening..." : pastDue ? "Pay now" : "Finish payment"}
      </Button>
      {error && <p className="text-destructive">{error}</p>}
    </div>
  );
}

/** What the change that waits for its payment is, its cost, and the deadline. */
function waitingChange(subscription: PaidSubscription): string {
  const { pendingChange, changePayBy } = subscription;
  const payBy = new Date(changePayBy!).toLocaleString("en-US", {
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  if (!pendingChange) {
    return `Your plan change is waiting for your payment. Pay by ${payBy}.`;
  }
  const { plan, billingInterval, seats, addonBlocks, amountDue } =
    pendingChange;
  const parts: string[] = [];
  if (plan !== subscription.plan) {
    parts.push(
      plan === "TEAM"
        ? `move to Team with ${countOf(seats, "seat")}`
        : `move to ${planName(plan)}`,
    );
  } else if (seats !== subscription.seats) {
    parts.push(`change to ${countOf(seats, "seat")}`);
  }
  if (billingInterval !== subscription.billingInterval) {
    parts.push(
      `switch to ${billingInterval === "year" ? "yearly" : "monthly"} billing`,
    );
  }
  if (addonBlocks !== subscription.addonBlocks) {
    parts.push(`change to ${countOf(addonBlocks, "block")} of extra storage`);
  }
  const what = parts.length > 0 ? parts.join(" and ") : "plan change";
  return amountDue === null
    ? `Your ${what} is waiting for your payment. Pay by ${payBy}.`
    : `Your ${what} costs ${formatCents(amountDue)}. Pay by ${payBy}.`;
}

function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

const EXCEPT_CO_AUTHORS =
  " except inviting co-authors and co-GMs, which comes with the Team plan";

function PlanDescription({
  billing,
  onChange,
}: {
  billing: BillingSummary;
  onChange: (billing: BillingSummary) => void;
}) {
  const text = "mt-2 text-sm leading-relaxed text-muted-foreground";
  const complimentary = billing.complimentary;
  if (complimentary) {
    const name = planName(complimentary.plan);
    const seats =
      complimentary.plan === "TEAM" && complimentary.seats > 1
        ? ` for ${complimentary.seats} seats`
        : "";
    const paid = billing.subscription;
    return (
      <>
        <p className={text}>
          {complimentary.endsAt
            ? `The Loreum team gave you ${name}${seats} until ${formatBillingDate(complimentary.endsAt)}, at no charge.`
            : `The Loreum team gave you ${name}${seats} at no charge.`}{" "}
          {billing.billingEnabled
            ? "Every feature and limit of the plan applies."
            : `Loreum is in early access, so every feature is open to you${complimentary.plan === "TEAM" ? "" : EXCEPT_CO_AUTHORS}, and your image storage is the plan's allowance.`}
        </p>
        {paid && (
          <>
            <p className={text}>
              You also pay for {planName(paid.plan)}
              {paid.billingInterval &&
                `, billed ${paid.billingInterval === "year" ? "yearly" : "monthly"}`}
              . You can cancel it under Manage billing.
            </p>
            <Renewal subscription={paid} onChange={onChange} />
          </>
        )}
      </>
    );
  }
  if (!billing.billingEnabled) {
    return (
      <p className={text}>
        Loreum is in early access, so every feature is open to you
        {EXCEPT_CO_AUTHORS}. Image storage is the one limit that applies: every
        account gets the Free allowance for now.
      </p>
    );
  }
  const subscription = billing.subscription;
  if (!subscription) {
    const max = billing.limits.maxProjects;
    return (
      <p className={text}>
        {max === null
          ? "Unlimited worlds."
          : `Up to ${max} ${max === 1 ? "world" : "worlds"} made since billing started. Worlds you made before then don't count.`}
      </p>
    );
  }
  return <Renewal subscription={subscription} onChange={onChange} />;
}

/** When the plan the account pays for renews or ends, and its billing period. */
function Renewal({
  subscription,
  onChange,
}: {
  subscription: PaidSubscription;
  onChange: (billing: BillingSummary) => void;
}) {
  const plan = paidPlanOf(subscription);
  const periodEnd = subscription.currentPeriodEnd
    ? formatBillingDate(subscription.currentPeriodEnd)
    : null;
  return (
    <>
      {periodEnd && subscription.status !== "PAST_DUE" && (
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {subscription.cancelAtPeriodEnd
            ? `${planName(subscription.plan)} ends on ${periodEnd}. You can renew it under Manage billing until then.`
            : `Renews on ${periodEnd}.`}
        </p>
      )}
      {plan &&
        !subscription.cancelAtPeriodEnd &&
        subscription.status !== "PAST_DUE" && (
          <IntervalSwitch plan={plan} onChange={onChange} />
        )}
    </>
  );
}

/**
 * Switches a paid plan between monthly and yearly. Loreum does it rather than the
 * billing portal so storage blocks move to the new interval's price too.
 */
function IntervalSwitch({
  plan,
  onChange,
}: {
  plan: PaidPlan;
  onChange: (billing: BillingSummary) => void;
}) {
  const [open, setOpen] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const target = plan.interval === "year" ? "month" : "year";
  const label = target === "year" ? "yearly billing" : "monthly billing";
  return (
    <div className="mt-3 text-sm">
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setRefusal(null);
          setOpen(true);
        }}
      >
        Switch to {label}
      </Button>
      {open && (
        <PlanChangeDialog
          title={`Switch to ${label}?`}
          confirmLabel="Switch"
          change={{ change: "interval", interval: target }}
          shown={plan}
          onChange={(billing, refused) => {
            // The plan may be on the other period by now.
            if (refused !== undefined) {
              setRefusal(refused);
              setOpen(false);
            }
            onChange(billing);
          }}
          onOpenChange={setOpen}
        />
      )}
      {refusal && (
        <p role="alert" className="mt-1 text-destructive">
          {refusal}
        </p>
      )}
    </div>
  );
}

/**
 * The seats of the Team plan the account holds, with the buttons to change
 * them or move to Pro when it pays for Team; or, for a paid Pro plan, the move to Team.
 */
function TeamSeats({
  billing,
  onChange,
}: {
  billing: BillingSummary;
  onChange: ShowBilling;
}) {
  const { teamSeats, subscription } = billing;
  const paidPlan = paidPlanOf(subscription);
  const section = "mt-5 space-y-2 border-t pt-4 text-sm";
  if (teamSeats) {
    return (
      <div className={section}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-medium">Seats</span>
          <span className="text-muted-foreground">
            {teamSeats.used} of {teamSeats.total} used
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          You are one seat, and so is each author or GM you invite, however many
          of your worlds they help with.
        </p>
        {paidPlan?.plan === "TEAM" && (
          <>
            <SeatControls
              used={teamSeats.used}
              plan={paidPlan}
              onChange={onChange}
            />
            <MoveToPro
              plan={paidPlan}
              losesCoAuthors={teamSeats.used > 1 && !billing.complimentary}
              onChange={onChange}
            />
          </>
        )}
      </div>
    );
  }
  if (!billing.teamAvailable || paidPlan?.plan !== "PRO") return null;
  return (
    <div className={section}>
      <MoveToTeam
        plan={paidPlan}
        suggestedSeats={suggestedTeamSeats(billing)}
        onChange={onChange}
      />
    </div>
  );
}

function MoveToPro({
  plan,
  losesCoAuthors,
  onChange,
}: {
  plan: PaidPlan;
  losesCoAuthors: boolean;
  onChange: ShowBilling;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Move to Pro
      </Button>
      {open && (
        <PlanChangeDialog
          title="Move to Pro?"
          confirmLabel="Move to Pro"
          change={{ change: "pro" }}
          shown={plan}
          onChange={onChange}
          onOpenChange={setOpen}
        >
          <p>Pro has one seat, yours, and less image storage.</p>
          {losesCoAuthors && (
            <p>
              Your co-authors will become read-only. We&apos;ll email you the
              date.
            </p>
          )}
        </PlanChangeDialog>
      )}
    </>
  );
}

function MoveToTeam({
  plan,
  suggestedSeats,
  onChange,
}: {
  plan: PaidPlan;
  suggestedSeats: number;
  onChange: ShowBilling;
}) {
  const [seats, setSeats] = useState(suggestedSeats);
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label htmlFor="team-seats" className="font-medium">
        Move to Team
        <span className="block text-xs font-normal text-muted-foreground">
          Seats for you and each co-author or co-GM, at{" "}
          {teamPrice(1, plan.interval)} each, plus tax
        </span>
      </label>
      <div className="flex items-center gap-2">
        <input
          id="team-seats"
          type="number"
          min={1}
          max={MAX_TEAM_SEATS}
          value={seats}
          onChange={(event) =>
            setSeats(
              Math.min(
                MAX_TEAM_SEATS,
                Math.max(1, Math.floor(Number(event.target.value) || 1)),
              ),
            )
          }
          className="h-9 w-20 rounded-md border bg-background px-2 text-right"
        />
        <Button variant="outline" onClick={() => setConfirming(true)}>
          Move to Team
        </Button>
      </div>
      {confirming && (
        <PlanChangeDialog
          title="Move to Team?"
          confirmLabel="Move to Team"
          change={{ change: "team", seats }}
          shown={plan}
          onChange={onChange}
          onOpenChange={setConfirming}
        >
          <p>Team has {countOf(seats, "seat")}, yours included.</p>
        </PlanChangeDialog>
      )}
    </div>
  );
}

/** Uploaded image storage: every image in projects this account owns. */
function ImageStorageMeter({ usage }: { usage: ImageStorageUsage }) {
  const share =
    usage.limitBytes > 0 ? Math.min(1, usage.usedBytes / usage.limitBytes) : 1;
  const summary = `${formatBytes(usage.usedBytes)} of ${formatBytes(usage.limitBytes)} used`;
  return (
    <div className="mt-5 border-t pt-4">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium">Image storage</span>
        <span className="text-muted-foreground">{summary}</span>
      </div>
      <div
        role="meter"
        aria-label="Image storage"
        aria-valuemin={0}
        aria-valuemax={usage.limitBytes}
        aria-valuenow={usage.usedBytes}
        aria-valuetext={summary}
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-signal"
          style={{ width: `${share * 100}%` }}
        />
      </div>
      {usage.source === "override" && (
        <p className="mt-2 text-xs text-muted-foreground">
          Your storage limit was set for your account by the Loreum team.
        </p>
      )}
    </div>
  );
}

/** The most blocks of extra storage the API sells one account. */
const MAX_STORAGE_BLOCKS = 100;

/** Extra storage in blocks on a paid plan. */
function StorageAddon({
  plan,
  blockBytes,
  onChange,
}: {
  plan: PaidPlan;
  blockBytes: number;
  onChange: (billing: BillingSummary) => void;
}) {
  const { blocks } = plan;
  const [wanted, setWanted] = useState(blocks);
  const [confirming, setConfirming] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  return (
    <div className="mt-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label htmlFor="storage-blocks" className="font-medium">
          Extra storage
          <span className="block text-xs font-normal text-muted-foreground">
            {formatBytes(blockBytes)} blocks at{" "}
            {plan.interval === "year" ? "$20 a year" : "$2 a month"} each, plus
            tax
          </span>
        </label>
        <div className="flex items-center gap-2">
          <input
            id="storage-blocks"
            type="number"
            min={0}
            max={MAX_STORAGE_BLOCKS}
            value={wanted}
            onChange={(event) =>
              setWanted(
                Math.min(
                  MAX_STORAGE_BLOCKS,
                  Math.max(0, Math.floor(Number(event.target.value) || 0)),
                ),
              )
            }
            className="h-9 w-20 rounded-md border bg-background px-2 text-right"
          />
          <Button
            variant="outline"
            disabled={wanted === blocks}
            onClick={() => {
              setRefusal(null);
              setConfirming(true);
            }}
          >
            Change
          </Button>
        </div>
      </div>
      {confirming && (
        <PlanChangeDialog
          title="Change your extra storage?"
          confirmLabel="Change storage"
          change={{ change: "storage", blocks: wanted }}
          shown={plan}
          onChange={(billing, refused) => {
            setWanted(billing.subscription?.addonBlocks ?? 0);
            // The number of blocks was chosen from the old one.
            if (refused !== undefined) {
              setRefusal(refused);
              setConfirming(false);
            }
            onChange(billing);
          }}
          onOpenChange={setConfirming}
        >
          <p>
            Your extra storage goes from {countOf(blocks, "block")} to{" "}
            {countOf(wanted, "block")}.
          </p>
        </PlanChangeDialog>
      )}
      {refusal && (
        <p role="alert" className="mt-2 text-destructive">
          {refusal}
        </p>
      )}
    </div>
  );
}

/** Says when older change history is deleted because the plan keeps less. */
function HistoryCutPanel({ cut }: { cut: HistoryCut }) {
  return (
    <SignalPanel label="Change history">
      <p className="p-6 text-sm leading-relaxed">
        {historyCutText(cut)} Upgrade before then to keep more.
      </p>
    </SignalPanel>
  );
}

/** The world picker for an account with more worlds than its plan allows. */
const authorList = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * The notice for an account whose plan no longer covers its Authors/GMs or
 * a world's players. The owner chooses who stays on each world's Members
 * page, which the list links to.
 */
function MembersOverLimitPanel({ notice }: { notice: MemberLimitNotice }) {
  const deadline = formatBillingDate(notice.readOnlyAfter);
  const passed = new Date(notice.readOnlyAfter).getTime() <= Date.now();
  const authors = notice.authors;
  const authorLabel = authors
    ? authorList.format(
        new Set(authors.kinds.map((k) => `${roleLabel(k, "AUTHOR")}s`)),
      ) || "Authors"
    : "";
  // Every world the notice touches, with what is over in it.
  const worlds = new Map<
    string,
    { id: string; slug: string; name: string; detail: string[] }
  >();
  for (const world of authors?.worlds ?? []) {
    worlds.set(world.id, {
      ...world,
      detail: [`${roleLabel(world.kind, "AUTHOR")}s`],
    });
  }
  for (const world of notice.worlds) {
    const players = `${world.count} ${roleLabel(world.kind, "PLAYER").toLowerCase()}s, ${world.limit} allowed`;
    const row = worlds.get(world.id);
    if (row) row.detail.push(players);
    else worlds.set(world.id, { ...world, detail: [players] });
  }
  const rows = [...worlds.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((row) => ({ ...row, detail: row.detail.join(" · ") }));
  return (
    <SignalPanel label="Choose who stays active">
      <div className="space-y-3 p-6 text-sm leading-relaxed">
        {authors && (
          <p>
            {authors.limit === 0
              ? `Your plan doesn't include ${authorLabel}, and your worlds have ${authors.count}.`
              : `Your plan has ${authors.limit === 1 ? "1 seat" : `${authors.limit} seats`} for ${authorLabel}, and your worlds have ${authors.count}.`}{" "}
            Each person takes one seat, however many of your worlds they help
            with.
          </p>
        )}
        <p className="text-muted-foreground">
          {passed
            ? `Since ${deadline}, the members past your plan's limits can read your worlds but can't change them. You can change who stays on each world's Members page, and adding seats or upgrading makes everyone active again.`
            : `Choose who stays active on each world's Members page by ${deadline}. After that the others become read-only; without a choice, the people who joined most recently become read-only first. No one is removed, and adding seats or upgrading makes everyone active again.`}
        </p>
      </div>
      {rows.length > 0 && (
        <ul className="divide-y border-t">
          {rows.map((world) => (
            <li
              key={world.id}
              className="flex items-center justify-between gap-4 px-6 py-3 text-sm"
            >
              <span className="min-w-0 truncate">
                <span className="font-medium">{world.name}</span>
                <span className="ml-2 text-xs text-muted-foreground">
                  {world.detail}
                </span>
              </span>
              <Link
                href={`/projects/${world.slug}/members`}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Choose
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SignalPanel>
  );
}

function OverLimitPanel({
  notice,
  onChange,
}: {
  notice: OverLimitNotice;
  onChange: (billing: BillingSummary) => void;
}) {
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const deadline = formatBillingDate(notice.readOnlyAfter);
  const passed = notice.worlds.some((world) => world.readOnly);
  const worlds = (count: number) =>
    count === 1 ? "1 world" : `${count} worlds`;

  const keep = async (projectId: string) => {
    setSaving(projectId);
    setError(null);
    try {
      onChange(
        await api<BillingSummary>("/billing/kept-world", {
          method: "PUT",
          body: JSON.stringify({ projectId }),
        }),
      );
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't save your choice.",
      );
    } finally {
      setSaving(null);
    }
  };

  return (
    <SignalPanel label="Choose your world">
      <div className="space-y-3 p-6 text-sm leading-relaxed">
        <p>
          Your plan includes {worlds(notice.maxProjects)} made since billing
          started, and you have {worlds(notice.worlds.length)}. Worlds you made
          before then stay editable.
        </p>
        <p className="text-muted-foreground">
          {passed
            ? notice.nextChoiceAt
              ? `Your other worlds are read-only. You can choose another world to edit on ${formatBillingDate(notice.nextChoiceAt)}, or upgrade to Pro to edit them all.`
              : "Your other worlds are read-only. You can choose another world to edit, or upgrade to Pro to edit them all."
            : `Choose the world you keep editing. On ${deadline} the others become read-only, and you can still read and export them. Without a choice, the world you changed most recently stays editable.`}
        </p>
      </div>
      <ul className="divide-y border-t">
        {notice.worlds.map((world) => {
          const kept = world.id === notice.keptProjectId;
          return (
            <li
              key={world.id}
              className="flex items-center justify-between gap-4 px-6 py-3 text-sm"
            >
              <span className="min-w-0 truncate">
                <span className="font-medium">{world.name}</span>
                {world.readOnly && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    Read-only
                  </span>
                )}
              </span>
              {kept ? (
                <span className="shrink-0 text-xs font-medium uppercase tracking-wider">
                  Kept editable
                </span>
              ) : (
                !notice.nextChoiceAt && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={saving !== null}
                    onClick={() => keep(world.id)}
                  >
                    {saving === world.id ? "Saving..." : "Keep this one"}
                  </Button>
                )
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="border-t px-6 py-3 text-sm text-destructive">
          {error}
        </p>
      )}
    </SignalPanel>
  );
}
