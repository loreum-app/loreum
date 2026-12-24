"use client";

import { useId, useState } from "react";
import type { Conversation, UpdateConversationRequest } from "@loreum/types";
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
import { ApiError } from "@/lib/api";
import { CONVERSATION_TEXT_LIMITS } from "@/lib/quests/conversations-api";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";

/**
 * Edits a conversation's name and notes. The form starts from the
 * conversation on mount, so render it only while it is open.
 */
export function ConversationDetailsDialog({
  projectSlug,
  conversation,
  onClose,
  onSave,
}: {
  projectSlug: string;
  conversation: Conversation;
  onClose: () => void;
  /** Receives only what changed. */
  onSave: (change: UpdateConversationRequest) => Promise<void>;
}) {
  const id = useId();
  const [name, setName] = useState(conversation.name);
  const [notes, setNotes] = useState(conversation.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty =
    name !== conversation.name || notes !== (conversation.notes ?? "");
  const onOpenChange = useDialogCloseGuard(true, dirty, onClose);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Give the conversation a name.");
      return;
    }
    const change: UpdateConversationRequest = {
      ...(name.trim() !== conversation.name && { name: name.trim() }),
      ...(notes.trim() !== (conversation.notes ?? "") && {
        notes: notes.trim() || null,
      }),
    };
    if (Object.keys(change).length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(change);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `Couldn't save the conversation: ${err.message}`
          : "Couldn't save the conversation. Check your connection and try again.",
      );
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>Name and notes</DialogTitle>
            <DialogDescription>
              Players never see a conversation or its notes.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor={`${id}-name`}>Name</Label>
              <Input
                id={`${id}-name`}
                value={name}
                maxLength={CONVERSATION_TEXT_LIMITS.name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}-notes`}>Notes</Label>
              <ReferenceTextarea
                id={`${id}-notes`}
                projectSlug={projectSlug}
                value={notes}
                onValueChange={setNotes}
                rows={4}
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="mt-4">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
