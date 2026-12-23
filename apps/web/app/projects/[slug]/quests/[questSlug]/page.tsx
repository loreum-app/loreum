"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { PlayerQuest, Quest } from "@loreum/types";
import { LoadFailure } from "@/components/load-failure";
import { PlayerQuestView } from "@/components/quests/player-quest-view";
import { QuestEditor } from "@/components/quests/quest-editor";
import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import {
  failureMessage,
  getQuest,
  isMissing,
  questsHref,
} from "@/lib/quests/api";
import { isAuthorQuest } from "@/lib/quests/list";
import { useRecordAddress } from "@/lib/use-record-address";
import { useRouteParams } from "@/lib/use-route-params";

type Load =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "failed"; message: string }
  | { status: "loaded"; quest: Quest | PlayerQuest };

export default function QuestPage() {
  const { slug } = useRouteParams<{ slug: string }>();
  const { slug: questSlug, visit, follow } = useRecordAddress();
  const [load, setLoad] = useState<Load>({ status: "loading" });

  const request = useCallback(
    (): Promise<Load> =>
      getQuest(slug, questSlug).then(
        (quest) => ({ status: "loaded", quest }),
        (error: unknown) =>
          isMissing(error)
            ? { status: "missing" }
            : {
                status: "failed",
                message: failureMessage(error, "load the quest"),
              },
      ),
    [slug, questSlug],
  );
  useEffect(() => {
    let current = true;
    void request().then((next) => current && setLoad(next));
    return () => {
      current = false;
    };
  }, [request, visit]);

  // The editor names its own page, since a rename there changes the name.
  useBreadcrumbLabel(
    load.status === "loaded" && !isAuthorQuest(load.quest)
      ? load.quest.name
      : undefined,
  );

  switch (load.status) {
    case "loading":
      return (
        <p className="py-24 text-center text-muted-foreground">Loading...</p>
      );
    case "missing":
      return (
        <div className="space-y-3 py-24 text-center text-muted-foreground">
          <p>There is no such quest.</p>
          <Link
            href={questsHref(slug)}
            className="text-link underline underline-offset-2"
          >
            See every quest
          </Link>
        </div>
      );
    case "failed":
      return (
        <LoadFailure
          message={load.message}
          onRetry={() => {
            setLoad({ status: "loading" });
            void request().then(setLoad);
          }}
        />
      );
    case "loaded":
      return isAuthorQuest(load.quest) ? (
        // The editor keeps its own copy, so another quest needs a new one.
        <QuestEditor
          key={load.quest.id}
          initial={load.quest}
          followAddress={follow}
        />
      ) : (
        <PlayerQuestView projectSlug={slug} quest={load.quest} />
      );
  }
}
