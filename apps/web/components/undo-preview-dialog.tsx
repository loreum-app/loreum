"use client";

import type { HistoryEntry } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Undo2 } from "lucide-react";
import { ChangeList } from "@/components/history/history-entry";

/** "character Brother Ostin", or "the style guide" for records without a name. */
function subjectOf(entry: HistoryEntry): string {
  return entry.record.name
    ? `${entry.record.kind} ${entry.record.name}`
    : `the ${entry.record.kind}`;
}

function consequence(entry: HistoryEntry): string {
  const subject = subjectOf(entry);
  switch (entry.operation) {
    case "CREATE":
      return `Undoing this deletes ${subject}.`;
    case "DELETE":
      return `Undoing this restores ${subject}.`;
    default:
      return entry.changes.length
        ? `Undoing this reverses these changes to ${subject}:`
        : `Undoing this returns ${subject} to its previous state.`;
  }
}

interface UndoPreviewDialogProps {
  entry: HistoryEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  confirming: boolean;
  /** Why the last attempt failed, e.g. a later change blocks this undo. */
  error?: string | null;
}

export function UndoPreviewDialog({
  entry,
  open,
  onOpenChange,
  onConfirm,
  confirming,
  error,
}: UndoPreviewDialogProps) {
  if (!entry) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Undo: {entry.summary}</DialogTitle>
          <DialogDescription>{consequence(entry)}</DialogDescription>
        </DialogHeader>

        {entry.undoes !== null && entry.undoes > 1 && (
          <p className="text-sm font-medium">
            This entry opens an action that changed several records. One undo
            takes back all {entry.undoes.toLocaleString("en")} of them.
          </p>
        )}

        {entry.operation === "UPDATE" && entry.changes.length > 0 && (
          <ChangeList changes={entry.changes} />
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={confirming}
          >
            Cancel
          </Button>
          <Button onClick={onConfirm} disabled={confirming}>
            <Undo2 className="mr-1 h-4 w-4" />
            {confirming ? "Undoing..." : "Confirm undo"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
