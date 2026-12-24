"use client";

import { useState } from "react";
import { Button } from "@loreum/ui/button";
import {
  type BillingInterval,
  changeSeats,
  type ShowBilling,
} from "@/lib/billing";
import { MAX_TEAM_SEATS, teamPrice } from "@/lib/plans";
import { ConfirmMemberDialog } from "@/components/members/member-dialogs";

interface SeatPlan {
  /** Seats of the owner's paid Team plan, the owner's own included. */
  total: number;
  interval: BillingInterval;
  onChange: ShowBilling;
}

/** Asks for `change` more seats, or fewer, than the page shows. */
function changeSeatsBy(
  change: 1 | -1,
  { total, interval, onChange }: SeatPlan,
): Promise<void> {
  return changeSeats(
    {
      seats: total + change,
      currentSeats: total,
      currentPlan: "TEAM",
      currentInterval: interval,
    },
    onChange,
  );
}

/** Adds one seat to a paid Team plan, after showing the new price. */
export function AddSeatButton({ total, interval, onChange }: SeatPlan) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={total >= MAX_TEAM_SEATS}
        onClick={() => setOpen(true)}
      >
        Add a seat
      </Button>
      {open && (
        <ConfirmMemberDialog
          title="Add a seat?"
          confirmLabel="Add seat"
          onOpenChange={setOpen}
          onConfirm={() => changeSeatsBy(1, { total, interval, onChange })}
        >
          <p>
            Your plan goes from {teamPrice(total, interval)} to{" "}
            {teamPrice(total + 1, interval)}, plus tax. The rest of this{" "}
            {interval} is charged now, and the seat is yours once the payment
            goes through.
          </p>
        </ConfirmMemberDialog>
      )}
    </>
  );
}

/** Adds and removes seats of a paid Team plan, and shows its price. */
export function SeatControls({
  used,
  total,
  interval,
  onChange,
}: SeatPlan & {
  /** Seats people take, the owner's included. */
  used: number;
}) {
  const [removing, setRemoving] = useState(false);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={total <= used}
          onClick={() => setRemoving(true)}
        >
          Remove a seat
        </Button>
        <AddSeatButton total={total} interval={interval} onChange={onChange} />
      </div>
      <p className="text-sm">
        <b className="font-semibold">{teamPrice(total, interval)}</b>, plus tax
      </p>
      {removing && (
        <ConfirmMemberDialog
          title="Remove a seat?"
          confirmLabel={total > used ? "Remove seat" : null}
          onOpenChange={setRemoving}
          onConfirm={() => changeSeatsBy(-1, { total, interval, onChange })}
        >
          {total > used ? (
            <p>
              Your plan goes from {teamPrice(total, interval)} to{" "}
              {teamPrice(total - 1, interval)}, plus tax, with credit for the
              rest of this {interval} on your next invoice. The seat&apos;s
              image storage and player places go with it.
            </p>
          ) : (
            <p>Every seat is in use, so there is none to remove.</p>
          )}
        </ConfirmMemberDialog>
      )}
    </div>
  );
}
