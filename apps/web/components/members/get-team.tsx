"use client";

import { useState } from "react";
import type {
  MemberAllowance,
  WorldKind,
  WorldMembersResponse,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ApiError } from "@/lib/api";
import {
  type BillingInterval,
  type ShowBilling,
  startCheckout,
} from "@/lib/billing";
import { roleLabel } from "@/lib/members";
import { useBusyUntilBack } from "@/lib/use-busy-until-back";
import { PlanChangeDialog } from "@/components/billing/plan-change-dialog";
import { MAX_TEAM_SEATS, teamPrice } from "@/lib/plans";

/** Seats for the owner, the Authors/GMs of their worlds, and `more` people. */
export function seatsFor(
  {
    allowance,
    limitNotice,
  }: Pick<WorldMembersResponse, "allowance" | "limitNotice">,
  more: number,
): number {
  // Authors/GMs who became read-only take no seat now and need one again.
  const authors = Math.max(
    allowance?.authorSeats.used ?? 0,
    limitNotice?.authors?.count ?? 0,
  );
  return Math.min(MAX_TEAM_SEATS, 1 + authors + more);
}

/**
 * Buys Team for an owner whose plan has no seats, from where they needed one.
 * Without a paid plan that goes through Stripe's checkout, which comes back
 * to `returnTo`; the owner of a paid Pro plan confirms the move to Team here.
 */
export function GetTeam({
  allowance,
  kind,
  minSeats,
  returnTo,
  onChange,
}: {
  allowance: MemberAllowance;
  kind: WorldKind;
  /** The seats that what the owner was doing needs, their own included. */
  minSeats: number;
  /** A path on this site. */
  returnTo: string;
  onChange: ShowBilling;
}) {
  const [seatsText, setSeatsText] = useState(String(minSeats));
  const [starting, setStarting] = useBusyUntilBack<BillingInterval>();
  const [error, setError] = useState<string | null>(null);
  const author = roleLabel(kind, "AUTHOR");
  const typed = Math.floor(Number(seatsText));
  const seats = Math.min(MAX_TEAM_SEATS, Math.max(minSeats, typed || minSeats));
  const proPlan =
    allowance.paidPlan?.plan === "PRO" ? allowance.paidPlan : null;
  const [moving, setMoving] = useState(false);

  const buy = async (interval: BillingInterval) => {
    setStarting(interval);
    setError(null);
    try {
      // The browser leaves for Stripe, so the buttons stay disabled.
      await startCheckout(interval, { team: { seats }, returnTo });
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't get the Team plan.",
      );
      setStarting(null);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-signal/60 bg-signal/5 p-3 text-sm">
      <p>
        {author}s come with the Team plan, where you and each {author} use one
        seat.
      </p>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="team-seats">Seats, counting yours</Label>
        <Input
          id="team-seats"
          type="number"
          min={minSeats}
          max={MAX_TEAM_SEATS}
          value={seatsText}
          onChange={(event) => setSeatsText(event.target.value)}
          onBlur={() => setSeatsText(String(seats))}
          className="w-20 text-right"
        />
      </div>
      {proPlan ? (
        <>
          <p>Team is {teamPrice(seats, proPlan.interval)}, plus tax.</p>
          <Button
            type="button"
            className="w-full"
            onClick={() => setMoving(true)}
          >
            Move to Team
          </Button>
          {moving && (
            <PlanChangeDialog
              title="Move to Team?"
              confirmLabel="Move to Team"
              change={{ change: "team", seats }}
              shown={proPlan}
              onChange={onChange}
              onOpenChange={setMoving}
            />
          )}
        </>
      ) : (
        <>
          <p>
            {teamPrice(seats, "month")} or {teamPrice(seats, "year")}, plus tax
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button
              type="button"
              disabled={starting !== null}
              onClick={() => void buy("month")}
            >
              {starting === "month"
                ? "Opening checkout..."
                : "Get Team monthly"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={starting !== null}
              onClick={() => void buy("year")}
            >
              {starting === "year" ? "Opening checkout..." : "Get Team yearly"}
            </Button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** The same in a dialog, which closes once the account has Team. */
export function GetTeamDialog({
  title,
  onOpenChange,
  children,
  ...team
}: React.ComponentProps<typeof GetTeam> & {
  title: string;
  onOpenChange: (open: boolean) => void;
  children?: React.ReactNode;
}) {
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
        <GetTeam {...team} />
      </DialogContent>
    </Dialog>
  );
}
