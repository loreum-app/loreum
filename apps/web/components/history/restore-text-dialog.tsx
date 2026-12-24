"use client";

import { useEffect, useState } from "react";
import { markerId } from "@loreum/rich-text/section-markers";
import type { HistoryEntry, RestorePreview } from "@loreum/types";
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
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const path = `/projects/${projectSlug}/history/${entry.id}/restore`;

  useEffect(() => {
    let stale = false;
    api<RestorePreview>(path)
      .then((res) => !stale && setPreview(res))
      .catch((err) => {
        if (stale) return;
        setError(
          err instanceof ApiError ? err.message : "Couldn't check this version",
        );
      });
    return () => {
      stale = true;
    };
  }, [path]);

  const texts = entry.restorableTexts.map(({ field, label }) => {
    const stored = entry.afterData?.[field];
    return { field, label, text: typeof stored === "string" ? stored : "" };
  });
  const effects = preview ? sectionEffects(preview) : [];

  const restore = async () => {
    setRestoring(true);
    setError(null);
    try {
      await api(path, { method: "POST" });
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

      {effects.length > 0 && (
        <ul
          aria-label="Secret sections"
          className="list-disc space-y-1 pl-5 text-sm text-muted-foreground"
        >
          {effects.map((effect) => (
            <li key={effect}>{effect}</li>
          ))}
        </ul>
      )}

      {preview && preview.exposed.length > 0 && (
        <section
          aria-label="Secret now"
          className="rounded-md border border-destructive/50 p-3 text-sm"
        >
          <p className="font-medium">
            {preview.exposed.length === 1
              ? "This passage is in a secret section now. After the restore, everyone who can read this record will see it."
              : "These passages are in a secret section now. After the restore, everyone who can read this record will see them."}
          </p>
          <ul className="mt-2 max-h-40 list-disc space-y-1 overflow-y-auto break-words pl-5">
            {preview.exposed.map((passage) => (
              <li key={passage}>{passage}</li>
            ))}
          </ul>
        </section>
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
        <Button onClick={restore} disabled={restoring || !preview}>
          <RotateCcw className="mr-1 h-4 w-4" />
          {restoring ? "Restoring..." : "Restore"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

/** What a restore does to the secret sections, one sentence for each effect. */
function sectionEffects({ sections, otherTexts }: RestorePreview): string[] {
  const { reworded, returning, removed, staying } = sections;
  const count = (n: number) => `${n} secret section${n === 1 ? "" : "s"}`;
  return [
    ...(reworded
      ? [
          reworded === 1
            ? `${count(1)} gets its earlier words back and will be shared with nobody.`
            : `${count(reworded)} get their earlier words back and will be shared with nobody.`,
        ]
      : []),
    ...(returning
      ? [
          `${count(returning)} deleted since then ${returning === 1 ? "comes" : "come"} back, shared with nobody.`,
        ]
      : []),
    ...(removed
      ? [
          `${count(removed)} added since then ${removed === 1 ? "is" : "are"} removed from the text.`,
        ]
      : []),
    ...(staying
      ? [
          staying === 1
            ? `${count(1)} stays in this text, because that version had it in another one.`
            : `${count(staying)} stay in this text, because that version had them in another one.`,
        ]
      : []),
    ...otherTexts.map(
      ({ label }) =>
        `${label} changes too, because a secret section moves back from it.`,
    ),
  ];
}

/** The text with each secret section's marker line in plain words. */
function withNamedSections(text: string): string {
  return text
    .split("\n")
    .map((line) => (markerId(line) === null ? line : "[Secret section]"))
    .join("\n");
}
