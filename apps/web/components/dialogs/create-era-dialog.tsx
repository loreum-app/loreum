"use client";

import { useState } from "react";
import type { Era } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { EraFormFields, eraRequest, useEraForm } from "@/components/era-form";
import type { TimelineConfig } from "@/lib/timeline-dates";

/**
 * Creates an era. The form starts empty on mount, so give the dialog a new
 * `key` for each open.
 */
export function CreateEraDialog({
  open,
  onOpenChange,
  projectSlug,
  config,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  config: TimelineConfig;
  onCreated: (era: Era) => void;
}) {
  const form = useEraForm();
  const [empty] = useState(form.values);
  const guardedOpenChange = useDialogCloseGuard(
    open,
    JSON.stringify(form.values) !== JSON.stringify(empty),
    onOpenChange,
    () => form.set(empty),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const request = eraRequest(form.values, config, form.unreadable);
    if ("error" in request) {
      setError(request.error);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const era = await api<Era>(`/projects/${projectSlug}/timeline/eras`, {
        method: "POST",
        body: JSON.stringify(request.body),
      });
      onCreated(era);
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `Couldn't create the era: ${err.message}`
          : "Couldn't create the era. Check your connection and try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>New era</DialogTitle>
            <DialogDescription>
              Name a period of your world&apos;s history. Events you place in it
              are grouped under it on the timeline.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4">
            <EraFormFields
              idPrefix="new-era"
              projectSlug={projectSlug}
              eraId={null}
              values={form.values}
              onChange={form.set}
              onUnreadableChange={(bounds) =>
                form.setUnreadable((current) => ({ ...current, ...bounds }))
              }
              config={config}
            />
            {error && (
              <p role="alert" className="mt-4 text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="mt-4">
            <Button type="submit" disabled={submitting}>
              {submitting ? "Creating..." : "Create era"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
