"use client";

import { useEffect, useMemo, useState } from "react";
import { playScript } from "@loreum/references";
import type { Conversation, Quest, StoryFact } from "@loreum/types";
import { listStoryFacts } from "@/lib/quests/api";
import { fetchConversation } from "@/lib/quests/conversations-api";
import { changedElsewhere } from "@/lib/quests/story-facts";
import { PlayDialog, type PlayLoad } from "./play-dialog";

interface Loaded {
  conversations: Conversation[];
  facts: StoryFact[];
}

/**
 * Plays a quest from its first card. The conversations its cards use are
 * loaded on each opening, so changes made to them since show.
 */
export function TryQuest({
  projectSlug,
  quest,
  open,
  onOpenChange,
}: {
  projectSlug: string;
  quest: Quest;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [loaded, setLoaded] = useState<Loaded | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A string, so an unrelated change to the quest doesn't load them again.
  const slugs = [
    ...new Set(quest.nodes.flatMap((node) => node.conversation?.slug ?? [])),
  ].join("\n");

  useEffect(() => {
    if (!open) return;
    let stale = false;
    Promise.all([
      Promise.all(
        slugs
          .split("\n")
          .filter(Boolean)
          .map((slug) => fetchConversation(projectSlug, slug)),
      ),
      listStoryFacts(projectSlug),
    ])
      .then(([conversations, facts]) => {
        if (!stale) setLoaded({ conversations, facts });
      })
      .catch(() => {
        if (!stale) setLoaded("failed");
      });
    return () => {
      stale = true;
      setLoaded(null);
    };
  }, [open, projectSlug, slugs, attempt]);

  const load = useMemo((): PlayLoad => {
    if (loaded === null) return { status: "loading" };
    if (loaded === "failed") {
      return { status: "failed", retry: () => setAttempt((n) => n + 1) };
    }
    const { conversations, facts } = loaded;
    return {
      status: "ready",
      material: {
        script: playScript({
          quest,
          conversations,
          changedElsewhere: changedElsewhere(facts, [
            quest.id,
            ...conversations.map((conversation) => conversation.id),
          ]),
        }),
        lines: new Map(
          conversations
            .flatMap((conversation) => conversation.lines)
            .map((line) => [line.id, line]),
        ),
        nodes: new Map(quest.nodes.map((node) => [node.id, node])),
      },
    };
  }, [loaded, quest]);

  return (
    <PlayDialog
      projectSlug={projectSlug}
      title={quest.name}
      load={load}
      open={open}
      onOpenChange={onOpenChange}
    />
  );
}
