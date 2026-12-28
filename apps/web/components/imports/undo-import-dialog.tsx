"use client";

import type { ImportPart } from "@loreum/types";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";

export const counted = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

/** Asks before a whole import is taken back, and says what stays. */
export function UndoImportDialog({
  open,
  onOpenChange,
  parts,
  onUndo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  parts: readonly ImportPart[];
  /** Starts the undo; rejects with the reason when it can't. */
  onUndo: () => Promise<void>;
}) {
  /** Records that an undo of the import can't reach. */
  const outOfReach = parts
    .filter(({ undo }) => undo === "expired" || undo === "beyond")
    .reduce((total, { records }) => total + records, 0);

  return (
    <ConfirmDeleteDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Undo this import?"
      description={[
        "What it created is deleted, and what it updated goes back to how it was. The world itself stays. This can't be taken back.",
        outOfReach > 0 &&
          `The world's history doesn't hold all of this import, so ${counted(outOfReach, "record")} ${outOfReach === 1 ? "stays" : "stay"} as ${outOfReach === 1 ? "it is" : "they are"}.`,
      ]
        .filter(Boolean)
        .join(" ")}
      confirmLabel="Undo"
      pendingLabel="Starting..."
      onConfirm={onUndo}
    />
  );
}
