"use client";

import type { Quest } from "@loreum/types";

interface TryQuestProps {
  projectSlug: string;
  quest: Quest;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Plays a quest. Not built yet, so opening it shows nothing. */
export const TryQuest: (props: TryQuestProps) => null = () => null;
