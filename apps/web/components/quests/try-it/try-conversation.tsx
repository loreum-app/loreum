"use client";

import { useMemo } from "react";
import { playScript } from "@loreum/references";
import type { Conversation, StoryFact } from "@loreum/types";
import { changedElsewhere } from "@/lib/quests/story-facts";
import { PlayDialog } from "./play-dialog";

/** Plays one conversation by itself, from its first line. */
export function TryConversation({
  projectSlug,
  conversation,
  facts,
  open,
  onOpenChange,
}: {
  projectSlug: string;
  conversation: Conversation;
  /** The world's facts, which tell a tracked condition from a note. */
  facts: readonly StoryFact[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const material = useMemo(
    () => ({
      script: playScript({
        conversation,
        changedElsewhere: changedElsewhere(facts, [conversation.id]),
      }),
      lines: new Map(conversation.lines.map((line) => [line.id, line])),
      nodes: new Map(),
    }),
    [conversation, facts],
  );
  return (
    <PlayDialog
      projectSlug={projectSlug}
      title={conversation.name}
      load={{ status: "ready", material }}
      open={open}
      onOpenChange={onOpenChange}
    />
  );
}
