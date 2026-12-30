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
        "Loreum deletes the records that this import created. Records that the import updated go back to how they were. The world itself is not deleted. You can't reverse this.",
        outOfReach > 0 &&
          `${counted(outOfReach, "record")} can't be undone, because the world's history doesn't go back far enough.`,
      ]
        .filter(Boolean)
        .join(" ")}
      confirmLabel="Undo"
      pendingLabel="Starting..."
      onConfirm={onUndo}
    />
  );
}
