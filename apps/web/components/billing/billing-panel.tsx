"use client";

import { useState } from "react";
import Link from "next/link";
import type {
  BillingSummary,
  ImageStorageUsage,
  MemberLimitNotice,
  OverLimitNotice,
} from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { api, ApiError } from "@/lib/api";
import { formatBytes } from "@/lib/images";
import {
  changeStorage,
  formatBillingDate,
  moveToTeam,
  openBillingPortal,
  planName,
  type ShowBilling,
} from "@/lib/billing";
import { roleLabel } from "@/lib/members";
import { MAX_TEAM_SEATS, teamPrice } from "@/lib/plans";
import { SignalPanel } from "@/components/signal-panel";
import { ConfirmMemberDialog } from "@/components/members/member-dialogs";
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
  const [opening, setOpening] = useState(false);
  const subscription = billing?.subscription;

  const manage = async () => {
    setOpening(true);
    setError(null);
    try {
      await openBillingPortal();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't open billing.",
      );
      setOpening(false);
    }
  };

  // After a refusal, the control for seats or for the move to Team is gone
  // when the account turns out to be on another plan, so the panel says why.
  const showSeats: ShowBilling = (next, refusal) => {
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
              {checkoutReturned && billing.plan === "FREE" && (
                <p className="mt-2 text-sm leading-relaxed">
                  Thanks for subscribing. Your plan shows here once Stripe
                  confirms the payment, usually within a minute; reload the page
                  to check.
                </p>
              )}
              <PlanDescription billing={billing} onChange={onChange} />
              <TeamSeats billing={billing} onChange={showSeats} />
              <ImageStorageMeter usage={billing.imageStorage} />
              {subscription &&
                subscription.plan !== "FREE" &&
                subscription.billingInterval &&
                billing.limits.addonBlockBytes && (
                  <StorageAddon
                    blocks={subscription.addonBlocks}
                    blockBytes={billing.limits.addonBlockBytes}
                    plan={subscription.plan}
                    interval={subscription.billingInterval}
                    onChange={onChange}
                  />
                )}
              {billing.billingEnabled && (
                <div className="mt-5 flex flex-wrap gap-3 border-t pt-4">
                  {billing.canManageBilling && (
                    <Button
                      variant="outline"
                      disabled={opening}
                      onClick={manage}
                    >
                      {opening ? "Opening..." : "Manage billing"}
                    </Button>
                  )}
                  {!billing.subscription && !billing.complimentary && (
                    <Link href="/pricing" className={buttonVariants()}>
                      See Pro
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
    return (
      <p className={text}>
        {complimentary.endsAt
          ? `The Loreum team gave you ${name}${seats} until ${formatBillingDate(complimentary.endsAt)}, at no charge.`
          : `The Loreum team gave you ${name}${seats} at no charge.`}{" "}
        {billing.billingEnabled
          ? "Every feature and limit of the plan applies."
          : `Loreum is in early access, so every feature is open to you${complimentary.plan === "TEAM" ? "" : EXCEPT_CO_AUTHORS}, and your image storage is the plan's allowance.`}
      </p>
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
  const periodEnd = subscription.currentPeriodEnd
    ? formatBillingDate(subscription.currentPeriodEnd)
    : null;
  return (
    <>
      {subscription.status === "PAST_DUE" && (
        <p
          role="alert"
          className="mt-2 text-sm leading-relaxed text-destructive"
        >
          Your last payment didn&apos;t go through. Stripe is trying again;
          update your card under Manage billing to keep{" "}
          {planName(subscription.plan)}.
        </p>
      )}
      {periodEnd && (
        <p className={text}>
          {subscription.cancelAtPeriodEnd
            ? `${planName(subscription.plan)} ends on ${periodEnd}. You can renew it under Manage billing until then.`
            : `Renews on ${periodEnd}.`}
        </p>
      )}
      {subscription.billingInterval && (
        <IntervalSwitch
          interval={subscription.billingInterval}
          onChange={onChange}
        />
      )}
    </>
  );
}

/**
 * Switches a paid plan between monthly and yearly. Loreum does it rather than the
 * billing portal so storage blocks move to the new interval's price too.
 */
function IntervalSwitch({
  interval,
  onChange,
}: {
  interval: "month" | "year";
  onChange: (billing: BillingSummary) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = interval === "year" ? "month" : "year";

  const change = async () => {
    setSaving(true);
    setError(null);
    try {
      onChange(
        await api<BillingSummary>("/billing/interval", {
          method: "PUT",
          body: JSON.stringify({ interval: target }),
        }),
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't change your billing period.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 text-sm">
      <Button variant="outline" size="sm" disabled={saving} onClick={change}>
        {saving
          ? "Switching..."
          : target === "year"
            ? "Switch to yearly billing"
            : "Switch to monthly billing"}
      </Button>
      <p className="mt-1 text-xs text-muted-foreground">
        A new {target === "year" ? "yearly" : "monthly"} period starts at once,
        charged now with credit for the time left on this one. Extra storage
        keeps its blocks.
      </p>
      {error && (
        <p role="alert" className="mt-1 text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The seats of the Team plan the account holds, with the buttons to change
 * them when it pays for the plan; or, for a paid Pro plan, the move to Team.
 */
function TeamSeats({
  billing,
  onChange,
}: {
  billing: BillingSummary;
  onChange: ShowBilling;
}) {
  const { teamSeats, subscription, planSource } = billing;
  const section = "mt-5 space-y-2 border-t pt-4 text-sm";
  if (teamSeats) {
    const interval = subscription?.billingInterval;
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
        {planSource === "paid" && interval && (
          <SeatControls
            {...teamSeats}
            interval={interval}
            onChange={onChange}
          />
        )}
      </div>
    );
  }
  if (
    !billing.teamAvailable ||
    planSource !== "paid" ||
    subscription?.plan !== "PRO" ||
    !subscription.billingInterval
  ) {
    return null;
  }
  return (
    <div className={section}>
      <MoveToTeam interval={subscription.billingInterval} onChange={onChange} />
    </div>
  );
}

function MoveToTeam({
  interval,
  onChange,
}: {
  interval: "month" | "year";
  onChange: ShowBilling;
}) {
  const [seats, setSeats] = useState(2);
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label htmlFor="team-seats" className="font-medium">
        Move to Team
        <span className="block text-xs font-normal text-muted-foreground">
          Seats for you and each co-author or co-GM, at {teamPrice(1, interval)}{" "}
          each, plus tax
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
        <ConfirmMemberDialog
          title="Move to Team?"
          confirmLabel="Move to Team"
          onOpenChange={setConfirming}
          onConfirm={() =>
            moveToTeam(
              { seats, currentPlan: "PRO", currentInterval: interval },
              onChange,
            )
          }
        >
          <p>
            Team with {seats === 1 ? "1 seat" : `${seats} seats`} is{" "}
            {teamPrice(seats, interval)}, plus tax. The rest of this {interval}{" "}
            is charged now, with credit for the unused part of Pro.
          </p>
        </ConfirmMemberDialog>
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

/** Extra storage in blocks on a paid plan. */
function StorageAddon({
  blocks,
  blockBytes,
  plan,
  interval,
  onChange,
}: {
  blocks: number;
  blockBytes: number;
  plan: "PRO" | "TEAM";
  interval: "month" | "year";
  onChange: (billing: BillingSummary) => void;
}) {
  const yearly = interval === "year";
  const [wanted, setWanted] = useState(blocks);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const block = formatBytes(blockBytes);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await changeStorage(
        {
          blocks: wanted,
          currentBlocks: blocks,
          currentPlan: plan,
          currentInterval: interval,
        },
        (billing) => {
          setWanted(billing.subscription?.addonBlocks ?? 0);
          onChange(billing);
        },
      );
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't change your storage.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label htmlFor="storage-blocks" className="font-medium">
          Extra storage
          <span className="block text-xs font-normal text-muted-foreground">
            {block} blocks at {yearly ? "$20 a year" : "$2 a month"} each, plus
            tax
          </span>
        </label>
        <div className="flex items-center gap-2">
          <input
            id="storage-blocks"
            type="number"
            min={0}
            max={100}
            value={wanted}
            onChange={(event) =>
              setWanted(
                Math.max(0, Math.floor(Number(event.target.value) || 0)),
              )
            }
            className="h-9 w-20 rounded-md border bg-background px-2 text-right"
          />
          <Button
            variant="outline"
            disabled={saving || wanted === blocks}
            onClick={save}
          >
            {saving ? "Saving..." : "Save"}
          </Button>
        </div>
      </div>
      {wanted > blocks && (
        <p className="mt-2 text-xs text-muted-foreground">
          The added blocks are charged now for the rest of this{" "}
          {yearly ? "year" : "month"}, and the storage is yours once the payment
          goes through.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      )}
    </div>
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
            : `Choose who stays active on each world's Members page by ${deadline}. After that the others become read-only; without a choice, the people who joined most recently become read-only first. Nothing is deleted, and adding seats or upgrading makes everyone active again.`}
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
            ? "Your other worlds are read-only. You can switch which world you keep editing, delete worlds you no longer need, or upgrade to Pro to edit them all."
            : `Choose the world you keep editing. On ${deadline} the others become read-only; nothing is deleted. Without a choice, the world you changed most recently stays editable.`}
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
                <Button
                  variant="outline"
                  size="sm"
                  disabled={saving !== null}
                  onClick={() => keep(world.id)}
                >
                  {saving === world.id ? "Saving..." : "Keep this one"}
                </Button>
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
