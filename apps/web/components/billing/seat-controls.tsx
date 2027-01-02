"use client";

import { useState } from "react";
import type { PaidPlan } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import type { ShowBilling } from "@/lib/billing";
import { MAX_TEAM_SEATS, teamPrice } from "@/lib/plans";
import { PlanChangeDialog } from "./plan-change-dialog";

interface SeatPlan {
  /** The owner's paid Team plan. */
  plan: PaidPlan;
  onChange: ShowBilling;
}

/** Adds one seat to a paid Team plan, after showing what it costs. */
export function AddSeatButton({ plan, onChange }: SeatPlan) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={plan.seats >= MAX_TEAM_SEATS}
        onClick={() => setOpen(true)}
      >
        Add a seat
      </Button>
      {open && (
        <PlanChangeDialog
          title="Add a seat?"
          confirmLabel="Add seat"
          change={{ change: "seats", seats: plan.seats + 1 }}
          shown={plan}
          onChange={onChange}
          onOpenChange={setOpen}
        />
      )}
    </>
  );
}

/** Adds and removes seats of a paid Team plan, and shows its price. */
export function SeatControls({
  used,
  plan,
  onChange,
}: SeatPlan & {
  /** Seats people take, the owner's included. */
  used: number;
}) {
  const [removing, setRemoving] = useState(false);
  const hasFreeSeat = plan.seats > used;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasFreeSeat}
          onClick={() => setRemoving(true)}
        >
          Remove a seat
        </Button>
        <AddSeatButton plan={plan} onChange={onChange} />
      </div>
      <p className="text-sm">
        <b className="font-semibold">{teamPrice(plan.seats, plan.interval)}</b>,
        plus tax
      </p>
      {used > 1 && !hasFreeSeat && (
        <p className="text-sm text-muted-foreground">
          Every seat is in use. To free one, remove someone on a world&apos;s
          Members page.
        </p>
      )}
      {removing && (
        <PlanChangeDialog
          title="Remove a seat?"
          confirmLabel="Remove seat"
          change={{ change: "seats", seats: plan.seats - 1 }}
          shown={plan}
          // The free seat can be taken while the dialog is open.
          blocked={
            hasFreeSeat
              ? null
              : "Every seat is in use, so there is none to remove."
          }
          onChange={onChange}
          onOpenChange={setRemoving}
        >
          <p>The seat&apos;s image storage and player places go with it.</p>
        </PlanChangeDialog>
      )}
    </div>
  );
}
