"use client";

import { useEffect, useState } from "react";
import { WORLD_KIND_RULES, type WorldKind } from "@loreum/types";
import { isMissing, listQuests } from "./api";

/**
 * Whether the open world has a Quests section: its type has one and the
 * server has quests turned on, which it answers with 404 when it hasn't.
 * False until the API answers, so the section never shows and then goes.
 */
export function useQuestsAvailable(
  projectSlug: string,
  kind: WorldKind,
): boolean {
  const { hasQuests } = WORLD_KIND_RULES[kind];
  const [answer, setAnswer] = useState<{
    projectSlug: string;
    available: boolean;
  } | null>(null);

  useEffect(() => {
    if (!hasQuests) return;
    let current = true;
    const settle = (available: boolean) =>
      current && setAnswer({ projectSlug, available });
    listQuests(projectSlug).then(
      () => settle(true),
      // The Quests page shows any other failure, with a way to retry.
      (error: unknown) => settle(!isMissing(error)),
    );
    return () => {
      current = false;
    };
  }, [projectSlug, hasQuests]);

  return hasQuests && answer?.projectSlug === projectSlug && answer.available;
}
