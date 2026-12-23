"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";
import type { Plotline } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ReferenceTextarea } from "@/components/references/reference-textarea";

interface CreatePlotlineDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  onCreated: (plotline: Plotline) => void;
  /**
   * Starting name, e.g. text typed into a picker. Read on mount only, so give
   * the dialog a new `key` when it changes.
   */
  initialName?: string;
}

export function CreatePlotlineDialog({
  open,
  onOpenChange,
  projectSlug,
  onCreated,
  initialName,
}: CreatePlotlineDialogProps) {
  const [name, setName] = useState(initialName ?? "");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName(initialName ?? "");
    setDescription("");
    setError(null);
  };
  const dirty = name !== (initialName ?? "") || description !== "";
  const guardedOpenChange = useDialogCloseGuard(
    open,
    dirty,
    onOpenChange,
    reset,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setSubmitting(true);
    setError(null);

    try {
      const plotline = await api<Plotline>(
        `/projects/${projectSlug}/storyboard/plotlines`,
        {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            description: description.trim() || undefined,
          }),
        },
      );
      reset();
      onCreated(plotline);
    } catch {
      setError("Failed to create plotline");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>New plotline</DialogTitle>
            <DialogDescription>
              Define a narrative thread in your story
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="plotline-name">Name</Label>
              <Input
                id="plotline-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="The Quest for the Ring"
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="plotline-desc">Description</Label>
              <ReferenceTextarea
                projectSlug={projectSlug}
                id="plotline-desc"
                value={description}
                onValueChange={(value) => setDescription(value)}
                placeholder="What is this plotline about..."
                rows={3}
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>

          <DialogFooter className="mt-4">
            <Button type="submit" disabled={submitting || !name.trim()}>
              {submitting ? "Creating..." : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
