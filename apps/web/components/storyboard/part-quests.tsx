"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  WORLD_KIND_RULES,
  type PlayerQuest,
  type QuestSummary,
  type WorldKind,
} from "@loreum/types";
import { QuestIcon } from "@/components/quests/icons";
import { api } from "@/lib/api";

type PartQuest = Pick<QuestSummary, "id" | "name" | "slug">;

const NONE: ReadonlyMap<string, PartQuest[]> = new Map();

/**
 * The world's quests by the id of the part (chapter) they belong to. Empty
 * while they load, and when they can't be: the server answers 404 while
 * quests are turned off, and the outline is complete without them.
 */
export function useQuestsByPart(
  projectSlug: string,
  kind: WorldKind,
): ReadonlyMap<string, PartQuest[]> {
  const { hasQuests } = WORLD_KIND_RULES[kind];
  const [byPart, setByPart] = useState(NONE);

  useEffect(() => {
    if (!hasQuests) return;
    let stale = false;
    api<(QuestSummary | PlayerQuest)[]>(`/projects/${projectSlug}/quests`).then(
      (quests) => {
        if (stale) return;
        const next = new Map<string, PartQuest[]>();
        for (const quest of quests) {
          // Players aren't told which part a quest belongs to.
          const part = "part" in quest ? quest.part : null;
          if (!part) continue;
          next.set(part.chapterId, [
            ...(next.get(part.chapterId) ?? []),
            quest,
          ]);
        }
        setByPart(next);
      },
      () => !stale && setByPart(NONE),
    );
    return () => {
      stale = true;
    };
  }, [projectSlug, hasQuests]);

  return hasQuests ? byPart : NONE;
}

/** A part's quests as links; nothing when it has none. */
export function PartQuests({
  projectSlug,
  partTitle,
  quests = [],
}: {
  projectSlug: string;
  /** Such as "Mission 1: First Berth", for the list's name. */
  partTitle: string;
  quests?: readonly PartQuest[];
}) {
  if (!quests.length) return null;
  return (
    <div className="mt-2 flex flex-wrap items-baseline gap-2 text-sm">
      <span aria-hidden className="text-muted-foreground">
        Quests
      </span>
      <ul aria-label={`Quests in ${partTitle}`} className="contents">
        {quests.map((quest) => (
          <li key={quest.id} className="min-w-0">
            <Link
              href={`/projects/${projectSlug}/quests/${quest.slug}`}
              className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-secondary px-2 py-0.5 text-xs text-secondary-foreground hover:bg-accent pointer-coarse:py-2 [&_svg]:size-3 [&_svg]:shrink-0"
            >
              <QuestIcon aria-hidden />
              <span className="truncate">{quest.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
