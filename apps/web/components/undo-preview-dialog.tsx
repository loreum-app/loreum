"use client";

import { useEffect, useState } from "react";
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
import { ApiError } from "@/lib/api";
import { previewUndo } from "@/lib/history";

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
  projectSlug: string;
  entry: HistoryEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  confirming: boolean;
  /** Why the last attempt failed, e.g. a later change blocks this undo. */
  error?: string | null;
}

export function UndoPreviewDialog(props: UndoPreviewDialogProps) {
  const { entry, open, onOpenChange } = props;
  if (!entry) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <UndoPreviewContent key={entry.id} {...props} entry={entry} />
    </Dialog>
  );
}

function UndoPreviewContent({
  projectSlug,
  entry,
  onOpenChange,
  onConfirm,
  confirming,
  error,
}: UndoPreviewDialogProps & { entry: HistoryEntry }) {
  /** What the undo would stop sharing; null until the server has answered. */
  const [notices, setNotices] = useState<string[] | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    previewUndo(projectSlug, entry.id)
      .then((found) => !stale && setNotices(found))
      .catch((err) => {
        if (stale) return;
        setPreviewError(
          err instanceof ApiError ? err.message : "Couldn't check this undo",
        );
      });
    return () => {
      stale = true;
    };
  }, [projectSlug, entry.id]);

  const problem = error ?? previewError;
  return (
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

      {notices?.map((notice) => (
        <p key={notice} className="text-sm font-medium">
          {notice}
        </p>
      ))}

      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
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
        <Button onClick={onConfirm} disabled={confirming || !notices}>
          <Undo2 className="mr-1 h-4 w-4" />
          {confirming ? "Undoing..." : "Confirm undo"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
