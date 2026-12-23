"use client";

import Link from "next/link";
import {
  Flag,
  MessageSquare,
  NotebookText,
  Split,
  type LucideIcon,
} from "lucide-react";
import type { QuestNodeKind } from "@loreum/types";
import { questHref } from "@/lib/quests/conversations-api";
import { endingDestinations } from "@/lib/quests/conversations-links";
import { useConversation } from "./editor-context";

const CARD_ICONS: Record<QuestNodeKind, LucideIcon> = {
  STEP: NotebookText,
  CHOICE: Split,
  CONVERSATION: MessageSquare,
  ENDING: Flag,
};

/**
 * The card each quest goes to after an ending, linked to the quest's
 * flowchart. Quests are named when more than one uses the conversation.
 */
export function EndingDestinations({ lineId }: { lineId: string }) {
  const { projectSlug, quests, snapshot } = useConversation();
  const destinations = endingDestinations(
    quests,
    snapshot.conversation.id,
    lineId,
  );
  const named = snapshot.conversation.quests.length > 1;
  return destinations.map(({ quest, cardId, node }) => {
    const Icon = node && CARD_ICONS[node.kind];
    return (
      <span
        key={`${quest.slug}/${cardId}`}
        className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1"
      >
        <Link
          href={questHref(projectSlug, quest.slug)}
          className="inline-flex min-w-0 items-center gap-1.5 rounded-md bg-muted px-2 py-0.5 text-xs leading-4 text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        >
          {Icon && <Icon aria-hidden className="size-3 shrink-0" />}
          {node ? node.title : "Not connected yet"}
        </Link>
        {named && <span className="text-xs">in {quest.name}</span>}
      </span>
    );
  });
}
