"use client";

import Link from "next/link";
import { EyeOff, MapPin } from "lucide-react";
import type {
  ConversationSummary,
  PlayerQuest,
  QuestSummary,
} from "@loreum/types";
import { People } from "@/components/quests/person-avatar";
import { referenceWords } from "@/lib/article-outline";
import { conversationHref, questHref } from "@/lib/quests/api";
import {
  counted,
  flowSummary,
  groupQuests,
  isAuthorSummary,
  isFinished,
  QUEST_STATUS_LABELS,
} from "@/lib/quests/list";
import { cn } from "@/lib/utils";

const rowClass =
  "grid gap-x-5 gap-y-2.5 px-[18px] py-4 text-sm transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring lg:items-center";

const listClass = "divide-y overflow-hidden rounded-xl border bg-card";

/** A small label beside a name, such as how a finished quest ended. */
export function QuestChip({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-md bg-secondary px-2 py-0.5 text-xs text-secondary-foreground [&_svg]:size-3",
        className,
      )}
    >
      {children}
    </span>
  );
}

function QuestRow({
  projectSlug,
  quest,
  audience,
}: {
  projectSlug: string;
  quest: QuestSummary | PlayerQuest;
  audience: string;
}) {
  const author = isAuthorSummary(quest) ? quest : null;
  return (
    <li>
      <Link
        href={questHref(projectSlug, quest.slug)}
        className={cn(
          rowClass,
          author
            ? "lg:grid-cols-[minmax(0,1fr)_150px_160px_150px_20px]"
            : "lg:grid-cols-[minmax(0,1fr)_170px_minmax(0,220px)]",
        )}
      >
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-display text-base font-semibold tracking-[-0.01em]">
            {quest.name}
            {isFinished(quest.status) && (
              <QuestChip className="font-sans font-normal tracking-normal">
                {QUEST_STATUS_LABELS[quest.status]}
              </QuestChip>
            )}
          </p>
          {quest.summary && (
            // The whole row is a link, so references read as their words.
            <p className="mt-0.5 line-clamp-2 text-muted-foreground lg:line-clamp-1">
              {referenceWords(quest.summary)}
            </p>
          )}
        </div>
        {(quest.giver || author) && (
          <div className={cn(!quest.giver && "max-lg:hidden")}>
            {quest.giver && <People people={[quest.giver]} />}
          </div>
        )}
        {author ? (
          <>
            <div
              className={cn(
                "flex min-w-0 items-center gap-1.5",
                !author.location && "max-lg:hidden",
              )}
            >
              {author.location && (
                <>
                  <MapPin
                    aria-hidden
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                  <span className="truncate">{author.location.name}</span>
                </>
              )}
            </div>
            <span className="text-muted-foreground">{flowSummary(author)}</span>
            <span className="text-muted-foreground max-lg:-mt-1">
              {!author.shownToPlayers && (
                <span className="flex items-center gap-1.5 text-xs">
                  <EyeOff aria-hidden className="size-4" />
                  <span className="lg:sr-only">Hidden from {audience}</span>
                </span>
              )}
            </span>
          </>
        ) : (
          quest.reward && (
            <span className="min-w-0 text-muted-foreground lg:truncate">
              Reward: {quest.reward}
            </span>
          )
        )}
      </Link>
    </li>
  );
}

export function QuestGroups({
  projectSlug,
  quests,
  audience,
}: {
  projectSlug: string;
  quests: (QuestSummary | PlayerQuest)[];
  /** Who hidden quests are hidden from, such as "players". */
  audience: string;
}) {
  return (
    <div className="space-y-7">
      {groupQuests(quests).map((group) => (
        <section key={group.title} aria-label={`${group.title} quests`}>
          <h2 className="mb-2.5 text-base">
            {group.title}{" "}
            <span className="font-sans text-[13px] font-normal tracking-normal text-muted-foreground">
              {group.quests.length}
            </span>
          </h2>
          <ul className={listClass}>
            {group.quests.map((quest) => (
              <QuestRow
                key={quest.id}
                projectSlug={projectSlug}
                quest={quest}
                audience={audience}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function ConversationRows({
  projectSlug,
  conversations,
}: {
  projectSlug: string;
  conversations: ConversationSummary[];
}) {
  return (
    <ul className={listClass}>
      {conversations.map((conversation) => (
        <li key={conversation.id}>
          <Link
            href={conversationHref(projectSlug, conversation.slug)}
            className={cn(
              rowClass,
              "lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_80px]",
            )}
          >
            <p className="font-display text-base font-semibold tracking-[-0.01em]">
              {conversation.name}
            </p>
            {conversation.speakers.length > 0 ? (
              <People people={conversation.speakers} />
            ) : (
              <span className="text-muted-foreground">Nobody speaks yet</span>
            )}
            <span className="text-muted-foreground">
              {conversation.quests.length > 0
                ? `Used in ${conversation.quests.map((quest) => quest.name).join(", ")}`
                : "Not used in a quest yet"}
            </span>
            <span className="text-muted-foreground lg:text-right">
              {counted(conversation.lineCount, "line")}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
