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
  pendingLabel = "Starting...",
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  parts: readonly ImportPart[];
  /** Starts the undo, or does it; rejects with the reason when it can't. */
  onUndo: () => Promise<void>;
  /** On the button until `onUndo` is done. */
  pendingLabel?: string;
  /** How far an undo is that runs while the dialog is open. */
  children?: React.ReactNode;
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
        "This deletes the records it created and puts the ones it updated back to how they were. You can't reverse this.",
        outOfReach > 0 &&
          `${counted(outOfReach, "record")} will stay as they are, because the history doesn't go back far enough.`,
      ]
        .filter(Boolean)
        .join(" ")}
      confirmLabel="Undo"
      pendingLabel={pendingLabel}
      onConfirm={onUndo}
    >
      {children}
    </ConfirmDeleteDialog>
  );
}
