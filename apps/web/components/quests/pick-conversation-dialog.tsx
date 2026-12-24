"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import type { Conversation } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { NewConversationDialog } from "@/components/quests/new-conversation-dialog";
import type { QuestChoices } from "@/lib/quests/use-quest-choices";

/** Picks the conversation a new card shows, or creates one. */
export function PickConversationDialog({
  open,
  onOpenChange,
  projectSlug,
  choices,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  choices: QuestChoices;
  onPick: (conversationId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const text = query.trim().toLowerCase();
  const matches = choices.conversations.filter(
    ({ name, speakers }) =>
      name.toLowerCase().includes(text) ||
      speakers.some((speaker) => speaker.name.toLowerCase().includes(text)),
  );
  const pick = (id: string) => {
    setQuery("");
    onOpenChange(false);
    onPick(id);
  };
  return (
    <>
      <Dialog
        open={open && !creating}
        onOpenChange={(next) => {
          if (!next) setQuery("");
          onOpenChange(next);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add a conversation</DialogTitle>
            <DialogDescription>
              The card gets one path for each way the conversation can end.
            </DialogDescription>
          </DialogHeader>
          {choices.conversations.length > 0 && (
            <>
              <Input
                aria-label="Search conversations"
                placeholder="Search conversations..."
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <ul className="-mx-2 max-h-72 overflow-y-auto">
                {matches.map((conversation) => (
                  <li key={conversation.id}>
                    <button
                      type="button"
                      onClick={() => pick(conversation.id)}
                      className="flex w-full items-baseline justify-between gap-4 rounded-md px-2 py-2 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span>{conversation.name}</span>
                      <span className="text-[13px] text-muted-foreground">
                        {conversation.speakers
                          .map((speaker) => speaker.name)
                          .join(", ")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {matches.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No conversations match.
                </p>
              )}
            </>
          )}
          {choices.error && (
            <p role="alert" className="text-sm text-destructive">
              {choices.error}
            </p>
          )}
          <Button variant="outline" onClick={() => setCreating(true)}>
            <Plus />
            New conversation
          </Button>
        </DialogContent>
      </Dialog>
      <NewConversationDialog
        open={open && creating}
        onOpenChange={setCreating}
        projectSlug={projectSlug}
        onCreated={(conversation: Conversation) => {
          choices.addConversation(conversation);
          setCreating(false);
          pick(conversation.id);
        }}
      />
    </>
  );
}
