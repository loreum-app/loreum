"use client";

import type { PlayerQuest } from "@loreum/types";
import { PageContainer } from "@/components/page-container";
import { People } from "@/components/quests/person-avatar";
import { QuestChip } from "@/components/quests/quest-rows";
import { InlineReferences } from "@/components/references/inline-references";
import { QUEST_STATUS_LABELS } from "@/lib/quests/list";

/** A quest as its players see it. The API sends them nothing else. */
export function PlayerQuestView({
  projectSlug,
  quest,
}: {
  projectSlug: string;
  quest: PlayerQuest;
}) {
  return (
    <PageContainer width="narrow">
      <article>
        <div className="flex flex-wrap items-center gap-3">
          <h1>{quest.name}</h1>
          <QuestChip>{QUEST_STATUS_LABELS[quest.status]}</QuestChip>
        </div>
        {quest.summary && (
          <p className="mt-4 leading-relaxed whitespace-pre-line">
            <InlineReferences projectSlug={projectSlug} text={quest.summary} />
          </p>
        )}
        {(quest.giver || quest.reward) && (
          <dl className="mt-6 grid gap-x-6 gap-y-3 border-t pt-6 text-sm sm:grid-cols-[8rem_1fr]">
            {quest.giver && (
              <>
                <dt className="text-muted-foreground">Quest giver</dt>
                <dd>
                  <People people={[quest.giver]} />
                </dd>
              </>
            )}
            {quest.reward && (
              <>
                <dt className="text-muted-foreground">Reward</dt>
                <dd>{quest.reward}</dd>
              </>
            )}
          </dl>
        )}
      </article>
    </PageContainer>
  );
}
