"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { MessageSquare, Plus } from "lucide-react";
import type {
  ConversationSummary,
  PlayerQuest,
  QuestSummary,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { LoadFailure } from "@/components/load-failure";
import { QuestIcon } from "@/components/quests/icons";
import { ImportQuests } from "@/components/quests/import-quests";
import { NewConversationDialog } from "@/components/quests/new-conversation-dialog";
import { NewQuestDialog } from "@/components/quests/new-quest-dialog";
import { ConversationRows, QuestGroups } from "@/components/quests/quest-rows";
import { QuestsTabs } from "@/components/quests/quests-tabs";
import { EmptyList } from "@/components/storyboard/rows";
import { ListHeader } from "@/components/workspace/entity-list";
import { MissingFilterNotice } from "@/components/workspace/missing-filter-notice";
import { audienceLabel, playedAtTable, useMembership } from "@/lib/members";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import {
  conversationHref,
  failureMessage,
  isMissing,
  listConversations,
  listQuests,
  questHref,
} from "@/lib/quests/api";

type Tab = "quests" | "conversations";

type Load =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "failed"; message: string }
  | { status: "quests"; quests: (QuestSummary | PlayerQuest)[] }
  | { status: "conversations"; conversations: ConversationSummary[] };

/**
 * The Quests section's two lists, each at its own address. Players and
 * readers get the quests shown to them and no tabs.
 */
export function QuestsSection({ tab }: { tab: Tab }) {
  const playerView = useMembership()?.role === "PLAYER";
  if (tab === "conversations" && playerView) {
    return (
      <p className="py-24 text-center text-muted-foreground">
        Only authors can read the conversations.
      </p>
    );
  }
  return <Lists tab={tab} playerView={playerView} />;
}

function Lists({ tab, playerView }: { tab: Tab; playerView: boolean }) {
  const router = useRouter();
  const { project } = useProject();
  const readOnly = useWorldReadOnly();
  const audience = audienceLabel(project.kind);
  const atTable = playedAtTable(project.kind);
  const projectSlug = project.slug;
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [creating, setCreating] = useState(false);
  // The Dashboard links here for the quests that nobody gives.
  const withoutGiver =
    useSearchParams().get("missing") === "giver" && !playerView;

  const reload = useCallback(() => {
    const request: Promise<Load> =
      tab === "quests"
        ? listQuests(projectSlug).then((quests) => ({
            status: "quests",
            quests,
          }))
        : listConversations(projectSlug).then((conversations) => ({
            status: "conversations",
            conversations,
          }));
    return request.catch((error: unknown): Load =>
      isMissing(error)
        ? { status: "missing" }
        : {
            status: "failed",
            message: failureMessage(error, `load the ${tab}`),
          },
    );
  }, [projectSlug, tab]);

  useEffect(() => {
    let current = true;
    void reload().then((next) => current && setLoad(next));
    return () => {
      current = false;
    };
  }, [reload]);

  if (load.status === "loading") {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }
  if (load.status === "missing") {
    return (
      <p className="py-24 text-center text-muted-foreground">
        This world has no Quests section.
      </p>
    );
  }
  if (load.status === "failed") {
    return (
      <LoadFailure
        message={load.message}
        onRetry={() => {
          setLoad({ status: "loading" });
          void reload().then(setLoad);
        }}
      />
    );
  }

  const count =
    load.status === "quests" ? load.quests.length : load.conversations.length;
  const create = (
    <Button onClick={() => setCreating(true)}>
      <Plus />
      {load.status === "quests" ? "New quest" : "New conversation"}
    </Button>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow="World"
        title="Quests"
        description={
          playerView
            ? `What ${atTable ? "your party" : "the player"} has been asked to do.`
            : `What ${atTable ? "the party" : "the player"} can be asked to do, and every way it can go.`
        }
        count={count}
        actions={readOnly || count === 0 ? undefined : create}
      />
      {!playerView && <QuestsTabs projectSlug={projectSlug} tab={tab} />}
      <div className="mt-7 space-y-7">
        {load.status === "quests" && (
          <ImportQuests
            projectSlug={projectSlug}
            onImported={() => void reload().then(setLoad)}
          />
        )}
        {load.status === "quests" ? (
          load.quests.length > 0 ? (
            <>
              {withoutGiver && (
                <MissingFilterNotice
                  noun="quests"
                  missing="giver"
                  found={load.quests.filter(({ giver }) => !giver).length}
                  allHref={`/projects/${projectSlug}/quests`}
                />
              )}
              <QuestGroups
                projectSlug={projectSlug}
                quests={
                  withoutGiver
                    ? load.quests.filter(({ giver }) => !giver)
                    : load.quests
                }
                audience={audience}
              />
            </>
          ) : (
            <EmptyList
              icon={QuestIcon}
              title={playerView ? "No quests to show yet" : "No quests yet"}
              hint="A quest is a flowchart of steps, choices, conversations, and endings."
              action={create}
            />
          )
        ) : load.conversations.length > 0 ? (
          <ConversationRows
            projectSlug={projectSlug}
            conversations={load.conversations}
          />
        ) : (
          <EmptyList
            icon={MessageSquare}
            title="No conversations yet"
            hint={`A conversation is what characters say and how ${atTable ? "the party" : "the player"} can reply. Quests can share one.`}
            action={create}
          />
        )}
      </div>
      {!readOnly &&
        (load.status === "quests" ? (
          <NewQuestDialog
            open={creating}
            onOpenChange={setCreating}
            projectSlug={projectSlug}
            audience={audience}
            onCreated={(quest) =>
              router.push(questHref(projectSlug, quest.slug))
            }
          />
        ) : (
          <NewConversationDialog
            open={creating}
            onOpenChange={setCreating}
            projectSlug={projectSlug}
            onCreated={(conversation) =>
              router.push(conversationHref(projectSlug, conversation.slug))
            }
          />
        ))}
    </div>
  );
}
