"use client";

import { useEffect, useRef, useState } from "react";
import type {
  ImportQuestsRequest,
  QuestImportItem,
  QuestImportLeftBehind,
  QuestImportResult,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { api, ApiError } from "@/lib/api";
import { useOptionalCustomTypes } from "@/lib/custom-types-context";
import { useCanAuthor } from "@/lib/project-context";

function importQuests(projectSlug: string, request: ImportQuestsRequest) {
  return api<QuestImportResult>(`/projects/${projectSlug}/quests/import`, {
    method: "POST",
    body: JSON.stringify(request),
  });
}

const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/**
 * Offers to move the records of the 5e template's old Quests type to quests.
 * Shows nothing when the world has none, or to someone who can't edit it.
 */
export function ImportQuests({
  projectSlug,
  onImported,
}: {
  projectSlug: string;
  /** Called once the quests have moved, so the page can load them. */
  onImported: () => void;
}) {
  const canAuthor = useCanAuthor();
  const customTypes = useOptionalCustomTypes();
  const [preview, setPreview] = useState<QuestImportResult | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!canAuthor) return;
    let stale = false;
    importQuests(projectSlug, { dryRun: true }).then(
      (result) => !stale && setPreview(result),
      // The Quests page reports its own failures; without an answer there is
      // nothing to offer.
      () => !stale && setPreview(null),
    );
    return () => {
      stale = true;
    };
  }, [projectSlug, canAuthor]);

  if (!canAuthor || !preview?.type || preview.quests.length === 0) return null;
  const count = plural(preview.quests.length, "quest");

  const move = async () => {
    await importQuests(projectSlug, {});
    setPreview(null);
    // The old type is gone from the sidebar.
    customTypes?.reload();
    onImported();
  };

  return (
    <section
      aria-label="Old quest records"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 p-4 text-sm"
    >
      <p className="min-w-0 flex-1 basis-64">
        This world keeps {count} as records of the type “{preview.type.name}”.
        Move them here to give them flowcharts, conversations, and endings.
      </p>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Move {count} here
      </Button>
      <ImportDialog
        open={open}
        onOpenChange={setOpen}
        preview={preview}
        typeName={preview.type.name}
        onConfirm={move}
      />
    </section>
  );
}

function ImportDialog({
  open,
  onOpenChange,
  preview,
  typeName,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preview: QuestImportResult;
  typeName: string;
  onConfirm: () => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set at once, so a second click can't start a second move.
  const inFlight = useRef(false);
  const count = plural(preview.quests.length, "quest");
  const leaving = preview.quests
    .map((quest) => ({ quest, left: leftBehindLines(quest.leftBehind) }))
    .filter(({ left }) => left.length > 0);

  const confirm = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't move the quests.",
      );
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        if (!next) setError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent showCloseButton={false} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Move {count} here</DialogTitle>
          <DialogDescription>
            Loreum makes a quest of each record, then deletes the records and
            the type “{typeName}”. You can undo the whole move in one step from
            the world&apos;s history.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[55vh] space-y-5 overflow-y-auto pr-1">
          <Part title="These become quests">
            {preview.quests.map((quest) => (
              <li
                key={quest.entityId}
                className="flex items-baseline justify-between gap-4"
              >
                <span className="min-w-0 break-words font-medium">
                  {quest.name}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {questState(quest)}
                </span>
              </li>
            ))}
          </Part>
          {preview.fields.length > 0 && (
            <p>
              These fields will refer to quests: {preview.fields.join("; ")}.
            </p>
          )}
          {preview.changedRecords > 0 && (
            <p>
              Links and field values in{" "}
              {plural(preview.changedRecords, "other record")} will point at the
              quests.
            </p>
          )}
          {leaving.length > 0 && (
            <Part
              title="These can't move"
              note="A quest has no place for them, so they are deleted with the old records. Undoing the move brings them back."
            >
              {leaving.map(({ quest, left }) => (
                <li key={quest.entityId}>
                  <p className="break-words font-medium">{quest.name}</p>
                  {left.map((line) => (
                    <p key={line} className="break-words text-muted-foreground">
                      {line}
                    </p>
                  ))}
                </li>
              ))}
            </Part>
          )}
          {preview.lostReferences.length > 0 && (
            <Part
              title="These fields will lose their record"
              note="They can refer to any record, but not to a quest."
            >
              {preview.lostReferences.map((reference, index) => (
                <li key={`${reference}-${index}`}>{reference}</li>
              ))}
            </Part>
          )}
          {preview.brokenFormulas.length > 0 && (
            <Part
              title="These formulas will stop working"
              note="They read a field of the old records. Change them before you next save those fields."
            >
              {preview.brokenFormulas.map((formula) => (
                <li key={formula}>{formula}</li>
              ))}
            </Part>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button onClick={confirm} disabled={pending}>
            {pending ? "Moving..." : `Move ${count}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Part({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h3 className="text-sm font-semibold">{title}</h3>
      {note && <p className="mt-0.5 text-muted-foreground">{note}</p>}
      <ul className="mt-2 space-y-2">{children}</ul>
    </section>
  );
}

/** "Active", or "Active, hidden" for a quest only authors will see. */
function questState({ status, shownToPlayers }: QuestImportItem): string {
  const label = status.charAt(0) + status.slice(1).toLowerCase();
  return shownToPlayers ? label : `${label}, hidden`;
}

function leftBehindLines(left: QuestImportLeftBehind): string[] {
  const list = (label: string, names: string[]) =>
    names.length ? [`${label}: ${names.join(", ")}`] : [];
  return [
    ...(left.images ? [plural(left.images, "image")] : []),
    ...(left.comments ? [plural(left.comments, "comment")] : []),
    ...list("Tags", left.tags),
    ...list("Relationships", left.relationships),
    ...list("Other names", left.otherNames),
    ...list("Status changes", left.statusChanges),
    ...list(
      "Listed in",
      left.listedIn.map(({ kind, name }) => `${name} (${kind})`),
    ),
    ...left.fields.map(({ label, value }) => `${label}: ${value}`),
  ];
}
