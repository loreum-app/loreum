"use client";

import { useMemo } from "react";
import { playScript } from "@loreum/references";
import type { Conversation, QuestPhrase } from "@loreum/types";
import { madeTrueElsewhere } from "@/lib/quests/conversations-links";
import { PlayDialog } from "./play-dialog";

/** Plays one conversation by itself, from its first line. */
export function TryConversation({
  projectSlug,
  conversation,
  phrases,
  open,
  onOpenChange,
}: {
  projectSlug: string;
  conversation: Conversation;
  /** The world's phrases, which tell a tracked condition from a note. */
  phrases: readonly QuestPhrase[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const material = useMemo(
    () => ({
      script: playScript({
        conversation,
        madeTrueElsewhere: madeTrueElsewhere(phrases, [conversation.id]),
      }),
      lines: new Map(conversation.lines.map((line) => [line.id, line])),
      nodes: new Map(),
    }),
    [conversation, phrases],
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
