"use client";

import { useState } from "react";
import type { BillingSummary } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { api } from "@/lib/api";
import type { BillingInterval } from "@/lib/billing";
import { MAX_TEAM_SEATS, teamPrice } from "@/lib/plans";
import { ConfirmMemberDialog } from "@/components/members/member-dialogs";

interface SeatPlan {
  /** Seats of the owner's paid Team plan, the owner's own included. */
  total: number;
  interval: BillingInterval;
  onChange: (billing: BillingSummary) => void;
}

async function saveSeats(seats: number): Promise<BillingSummary> {
  return api<BillingSummary>("/billing/seats", {
    method: "PUT",
    body: JSON.stringify({ seats }),
  });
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
          onConfirm={async () => onChange(await saveSeats(total + 1))}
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
          confirmLabel="Remove seat"
          onOpenChange={setRemoving}
          onConfirm={async () => onChange(await saveSeats(total - 1))}
        >
          <p>
            Your plan goes from {teamPrice(total, interval)} to{" "}
            {teamPrice(total - 1, interval)}, plus tax, with credit for the rest
            of this {interval} on your next invoice. The seat&apos;s image
            storage and player places go with it.
          </p>
        </ConfirmMemberDialog>
      )}
    </div>
  );
}
