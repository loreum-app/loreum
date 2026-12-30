"use client";

import { useState } from "react";
import Link from "next/link";
import type { ImportState, WorldImport } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { api } from "@/lib/api";
import { isUndone } from "@/lib/imports";
import { timeAgo } from "@/lib/relative-time";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";

const STATES: Record<ImportState, string> = {
  READING: "Reading the files",
  READY: "Ready for you to review",
  SAVING: "Importing",
  DONE: "Imported",
  UNDOING: "Undoing",
  FAILED: "The files couldn't be read",
};

const stateLabel = (one: WorldImport) =>
  one.state === "DONE" && isUndone(one) ? "Undone" : STATES[one.state];

export function filesLabel({ files }: WorldImport): string {
  const [first, ...rest] = files.map(({ name }) => name);
  return rest.length ? `${first} and ${rest.length} more` : (first ?? "");
}

export function ImportList({
  imports,
  onRemoved,
}: {
  imports: readonly WorldImport[];
  onRemoved: (id: string) => void;
}) {
  const [removing, setRemoving] = useState<WorldImport | null>(null);
  if (!imports.length) return null;
  return (
    <section aria-labelledby="your-imports" className="mt-8">
      <h2 id="your-imports" className="eyebrow text-muted-foreground">
        Your imports
      </h2>
      <ul className="mt-3 divide-y rounded-lg border">
        {imports.map((one) => (
          <li key={one.id} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <Link
                href={`/import/${one.id}`}
                className="block w-fit max-w-full truncate text-sm font-medium hover:underline"
              >
                {filesLabel(one)}
              </Link>
              <p className="text-xs text-muted-foreground">
                {stateLabel(one)} · {one.world?.name ?? one.newWorldName} ·{" "}
                {timeAgo(one.createdAt)}
              </p>
            </div>
            {one.state !== "SAVING" && one.state !== "UNDOING" && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove the import of ${filesLabel(one)}`}
                onClick={() => setRemoving(one)}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      <RemoveImportDialog
        removing={removing}
        onClose={() => setRemoving(null)}
        onRemoved={onRemoved}
      />
    </section>
  );
}

export function RemoveImportDialog({
  removing,
  onClose,
  onRemoved,
}: {
  removing: WorldImport | null;
  onClose: () => void;
  onRemoved: (id: string) => void;
}) {
  const saved =
    removing?.result != null &&
    removing.result.parts.length > 0 &&
    !isUndone(removing);
  return (
    <ConfirmDeleteDialog
      open={removing !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Remove this import?"
      description={
        saved
          ? "The imported records stay in your world. Loreum deletes the uploaded files and removes the import from your list."
          : "Loreum deletes the uploaded files and your choices. No records from this import are in your world."
      }
      confirmLabel="Remove"
      onConfirm={async () => {
        const { id } = removing!;
        await api(`/me/imports/${id}`, { method: "DELETE" });
        onRemoved(id);
      }}
    />
  );
}
