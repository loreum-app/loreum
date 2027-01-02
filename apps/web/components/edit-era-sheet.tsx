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
import {
  EraFormFields,
  eraFormValues,
  eraRequest,
  useEraForm,
  type EraFormValues,
} from "@/components/era-form";
import { LiveRecordForm } from "@/components/live/live-record";
import { EditConflicts } from "@/components/workspace/edit-conflicts";
import { secretText, wordsOf } from "@/lib/live/use-meanwhile";
import { useRecordForm } from "@/lib/live/use-record-form";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import { writtenWords } from "@/lib/world-dates";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";

/** The era's start and someone else's new end don't fit, or the reverse. */
class InvalidEra extends Error {}

const CONFLICT_LABELS = {
  name: "Name",
  color: "Color",
  start: "Start",
  end: "End",
  startWritten: "Start",
  endWritten: "End",
  description: "Description",
  secret: "Who knows this?",
};

/**
 * Edits or deletes an era. The form reads the era on mount, so give the sheet
 * a new `key` each time it opens.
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
  const edit = useRecordForm<EraFormValues, Era>({
    record: era,
    // Eras are read as a list; for one that is gone, the save says so.
    read: async (last) => {
      const eras = await api<Era[]>(`/projects/${projectSlug}/timeline/eras`);
      return eras.find(({ id }) => id === last.id) ?? last;
    },
    valuesOf: eraFormValues,
    values: form.values,
    setValues: form.set,
    words: wordsOf(CONFLICT_LABELS, {
      secret: secretText,
      startWritten: (value) => writtenWords(value, chartCalendar(config)),
      endWritten: (value) => writtenWords(value, chartCalendar(config)),
    }),
    // Grants merge by recipient on the server.
    names: { knowledge: null },
  });
  const stored = edit.opened ?? eraFormValues(era);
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
    const request = eraRequest(form.values, config, form.unreadable, era);
    if ("error" in request) {
      setError(request.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await edit.save(async ({ values, record, checked }) => {
        const merged = eraRequest(values, config, {}, record);
        if ("error" in merged) throw new InvalidEra(merged.error);
        const updated = await api<Era>(
          `/projects/${projectSlug}/timeline/eras/${record.slug}`,
          { method: "PATCH", body: JSON.stringify(checked(merged.body)) },
        );
        // Nothing is unsaved any more, so closing doesn't ask.
        form.set({ ...values, grants: null });
        edit.begin(updated);
        onUpdated(updated);
      });
      if (saved) onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof InvalidEra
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
        <LiveRecordForm model="Era" id={era.id}>
          {() => (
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
                  onUnreadableChange={(bounds) =>
                    form.setUnreadable((current) => ({ ...current, ...bounds }))
                  }
                  config={config}
                />
                <EditConflicts conflicts={edit.conflicts} className="mt-4" />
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
                <Button
                  type="submit"
                  disabled={saving || edit.conflicts.length > 0}
                >
                  {saving ? "Saving..." : "Save"}
                </Button>
              </SheetFooter>
            </form>
          )}
        </LiveRecordForm>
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
