"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { useProject } from "@/lib/project-context";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";
import type { Work as WorkBase, WorkFormat } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import {
  DEFAULT_WORK_FORMAT,
  WorkFormatPicker,
} from "@/components/storyboard/work-format";

type Work = WorkBase & { _count: { chapters: number } };

interface CreateWorkDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  onCreated: (work: Work) => void;
}

export function CreateWorkDialog({
  open,
  onOpenChange,
  projectSlug,
  onCreated,
}: CreateWorkDialogProps) {
  const { project } = useProject();
  const defaultFormat = DEFAULT_WORK_FORMAT[project.kind];
  const [title, setTitle] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [order, setOrder] = useState("1");
  const [chosenFormat, setChosenFormat] = useState<WorkFormat | null>(null);
  const format = chosenFormat ?? defaultFormat;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setTitle("");
    setSynopsis("");
    setOrder("1");
    setChosenFormat(null);
    setError(null);
  };
  const dirty =
    title !== "" ||
    synopsis !== "" ||
    order !== "1" ||
    format !== defaultFormat;
  const guardedOpenChange = useDialogCloseGuard(
    open,
    dirty,
    onOpenChange,
    reset,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    setSubmitting(true);
    setError(null);

    const orderNum = parseInt(order, 10) || 1;

    try {
      const work = await api<Work>(
        `/projects/${projectSlug}/storyboard/works`,
        {
          method: "POST",
          body: JSON.stringify({
            title: title.trim(),
            synopsis: synopsis.trim() || undefined,
            chronologicalOrder: orderNum,
            releaseOrder: orderNum,
            format,
          }),
        },
      );
      reset();
      onCreated(work);
    } catch {
      setError("Failed to create work");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>New work</DialogTitle>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            <div className="flex gap-4">
              <div className="min-w-0 flex-1 space-y-2">
                <Label htmlFor="work-title">Title</Label>
                <Input
                  id="work-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="The Fellowship of the Ring"
                  autoFocus
                />
              </div>
              <div className="w-24 shrink-0 space-y-2">
                <Label htmlFor="work-order">Order</Label>
                <Input
                  id="work-order"
                  type="number"
                  value={order}
                  onChange={(e) => setOrder(e.target.value)}
                  min="1"
                />
              </div>
            </div>
            <WorkFormatPicker value={format} onChange={setChosenFormat} />
            <div className="space-y-2">
              <Label htmlFor="work-synopsis">Synopsis</Label>
              <ReferenceTextarea
                projectSlug={projectSlug}
                id="work-synopsis"
                value={synopsis}
                onValueChange={(value) => setSynopsis(value)}
                placeholder="What is this work about..."
                rows={3}
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>

          <DialogFooter className="mt-4">
            <Button type="submit" disabled={submitting || !title.trim()}>
              {submitting ? "Creating..." : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
