"use client";

import { useState } from "react";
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
import { RotateCcw } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { markerId } from "@/lib/text-sections";
import {
  actorDisplay,
  formatHistoryDate,
} from "@/components/history/history-entry";

interface RestoreTextDialogProps {
  projectSlug: string;
  /** The entry whose texts to restore; null closes the dialog. */
  entry: HistoryEntry | null;
  onClose: () => void;
  /** Called after the texts were restored, before the dialog closes. */
  onRestored: () => void;
}

/**
 * Shows the texts a history entry left and, once confirmed, puts the record's
 * texts back to them.
 */
export function RestoreTextDialog({
  projectSlug,
  entry,
  onClose,
  onRestored,
}: RestoreTextDialogProps) {
  return (
    <Dialog open={entry !== null} onOpenChange={(open) => !open && onClose()}>
      {entry && (
        <RestoreTextContent
          key={entry.id}
          projectSlug={projectSlug}
          entry={entry}
          onClose={onClose}
          onRestored={onRestored}
        />
      )}
    </Dialog>
  );
}

function RestoreTextContent({
  projectSlug,
  entry,
  onClose,
  onRestored,
}: RestoreTextDialogProps & { entry: HistoryEntry }) {
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const texts = entry.restorableTexts.map(({ field, label }) => {
    const stored = entry.afterData?.[field];
    return { field, label, text: typeof stored === "string" ? stored : "" };
  });
  const hasSections = texts.some(({ text }) =>
    text.split("\n").some((line) => markerId(line) !== null),
  );

  const restore = async () => {
    setRestoring(true);
    setError(null);
    try {
      await api(`/projects/${projectSlug}/history/${entry.id}/restore`, {
        method: "POST",
      });
      onRestored();
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't restore this version",
      );
      setRestoring(false);
    }
  };

  return (
    <DialogContent className="sm:max-w-lg max-h-[80vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Restore this version?</DialogTitle>
        <DialogDescription>
          This replaces the current text with the version from{" "}
          {formatHistoryDate(entry.lastChangedAt ?? entry.createdAt)} by{" "}
          {actorDisplay(entry)}. The current text stays in the history, and
          everyone who can read this record will see the restored text.
        </DialogDescription>
      </DialogHeader>

      {texts.map(({ field, label, text }) => (
        <section key={field} aria-label={label}>
          <p className="mb-1 text-sm font-medium">{label}</p>
          <p className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-2 text-xs leading-relaxed">
            {text ? withNamedSections(text) : "Empty"}
          </p>
        </section>
      ))}

      {hasSections && (
        <p className="text-sm text-muted-foreground">
          Its secret sections are restored too. People you shared a section with
          after this version lose access if its words change, and a section
          deleted since then comes back shared with nobody.
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={restoring}>
          Cancel
        </Button>
        <Button onClick={restore} disabled={restoring}>
          <RotateCcw className="mr-1 h-4 w-4" />
          {restoring ? "Restoring..." : "Restore"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

/** The text with each secret section's marker line in plain words. */
function withNamedSections(text: string): string {
  return text
    .split("\n")
    .map((line) => (markerId(line) === null ? line : "[Secret section]"))
    .join("\n");
}
