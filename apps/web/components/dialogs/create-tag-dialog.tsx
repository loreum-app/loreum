"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";
import type { Tag as TagItem } from "@loreum/types";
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

interface CreateTagDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  onCreated: (tag: TagItem) => void;
}

const DEFAULT_COLOR = "#3b82f6";

export function CreateTagDialog({
  open,
  onOpenChange,
  projectSlug,
  onCreated,
}: CreateTagDialogProps) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(DEFAULT_COLOR);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName("");
    setColor(DEFAULT_COLOR);
    setError(null);
  };
  const dirty = name !== "" || color !== DEFAULT_COLOR;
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
      const tag = await api<TagItem>(`/projects/${projectSlug}/tags`, {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          color: color || undefined,
        }),
      });
      reset();
      onCreated(tag);
    } catch {
      setError("Failed to create tag");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent>
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>New tag</DialogTitle>
            <DialogDescription>
              Create a tag to organize your content
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            <div className="flex gap-4">
              <div className="flex-1 space-y-2">
                <Label htmlFor="tag-name">Name</Label>
                <Input
                  id="tag-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="fellowship"
                  autoFocus
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="tag-color">Color</Label>
                <Input
                  id="tag-color"
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-9 w-16 cursor-pointer p-1"
                />
              </div>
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
