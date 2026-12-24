"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import type { Era } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { Button } from "@loreum/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@loreum/ui/sheet";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { EraFormFields, eraRequest, useEraForm } from "@/components/era-form";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";

/**
 * Edits or deletes an era. The form reads the era on mount, so give the sheet
 * a new `key` for each era it opens.
 */
export function EditEraSheet({
  era,
  open,
  onOpenChange,
  projectSlug,
  config,
  onUpdated,
  onDeleted,
}: {
  era: Era;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  config: TimelineConfig;
  onUpdated: (era: Era) => void;
  onDeleted: (era: Era) => void;
}) {
  const form = useEraForm(era);
  // The values as last saved, for the unsaved-changes check.
  const [stored, setStored] = useState(form.values);
  const dirty = JSON.stringify(form.values) !== JSON.stringify(stored);
  const leave = useUnsavedChangesGuard(open && dirty, () => form.set(stored));

  /** Closes the sheet, asking first when the form has unsaved changes. */
  const handleOpenChange = (next: boolean) => {
    if (next) onOpenChange(true);
    else leave(() => onOpenChange(false));
  };
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const request = eraRequest(form.values);
    if ("error" in request) {
      setError(request.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await api<Era>(
        `/projects/${projectSlug}/timeline/eras/${era.slug}`,
        { method: "PATCH", body: JSON.stringify(request.body) },
      );
      const saved = { ...form.values, grants: null };
      setStored(saved);
      form.set(saved);
      onUpdated(updated);
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `Couldn't save: ${err.message}`
          : "Couldn't save. Check your connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    await api(`/projects/${projectSlug}/timeline/eras/${era.slug}`, {
      method: "DELETE",
    });
    onDeleted(era);
    onOpenChange(false);
  };

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent>
        <form onSubmit={handleSave} className="flex h-full flex-col">
          <SheetHeader>
            <SheetTitle>Edit era</SheetTitle>
            <SheetDescription>
              Dragging an event past the era&apos;s edges on the timeline
              stretches the era to fit it.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto px-4">
            <EraFormFields
              idPrefix="edit-era"
              projectSlug={projectSlug}
              eraId={era.id}
              values={form.values}
              onChange={form.set}
              config={config}
            />
            {error && (
              <p role="alert" className="mt-4 text-sm text-destructive">
                {error}
              </p>
            )}
          </div>

          <SheetFooter className="flex-row justify-between">
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setConfirmingDelete(true)}
            >
              <Trash2 />
              Delete
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save"}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
      <ConfirmDeleteDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        title={`Delete "${era.name}"?`}
        description="Its events stay on the timeline without an era. You can restore the era from the world's history."
        onConfirm={handleDelete}
      />
    </Sheet>
  );
}
