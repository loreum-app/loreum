"use client";

import { useState } from "react";
import type { Quest } from "@loreum/types";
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
import { createQuest, failureMessage } from "@/lib/quests/api";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";

export function NewQuestDialog({
  open,
  onOpenChange,
  projectSlug,
  audience,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  /** Who a quest is hidden from at first, such as "players". */
  audience: string;
  onCreated: (quest: Quest) => void;
}) {
  const [name, setName] = useState("");
  const [summary, setSummary] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName("");
    setSummary("");
    setError(null);
  };
  const guardedOpenChange = useDialogCloseGuard(
    open,
    name !== "" || summary !== "",
    onOpenChange,
    reset,
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const quest = await createQuest(projectSlug, {
        name: name.trim(),
        summary: summary.trim() || null,
      });
      reset();
      onCreated(quest);
    } catch (err) {
      setError(failureMessage(err, "create the quest"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>New quest</DialogTitle>
            <DialogDescription>
              It stays hidden from {audience} until you show it to them.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="quest-name">Name</Label>
              <Input
                id="quest-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="The Quiet Relay"
                maxLength={200}
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="quest-summary">
                Summary{" "}
                <span className="font-normal text-muted-foreground">
                  (optional)
                </span>
              </Label>
              <ReferenceTextarea
                projectSlug={projectSlug}
                id="quest-summary"
                value={summary}
                onValueChange={setSummary}
                placeholder="What the party is asked to do..."
                rows={3}
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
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
