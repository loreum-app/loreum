"use client";

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import type {
  ProjectSummaryCounts,
  ProjectSummaryResponse,
} from "@loreum/types";
import { Skeleton } from "@loreum/ui/skeleton";
import { LoadFailure } from "@/components/load-failure";
import { api } from "@/lib/api";
import { useWorldAccess } from "@/lib/members";
import { useProject } from "@/lib/project-context";
import { useQuestsAvailable } from "@/lib/quests/use-quests-available";
import { useRequest } from "@/lib/use-request";
import { CountTiles, CountTileSkeletons } from "./count-tiles";
import type { NewRecord } from "./create-record-dialog";
import { DashboardHeader } from "./dashboard-header";
import { GettingStarted } from "./getting-started";
import { NeedsAttention } from "./needs-attention";
import { RecentChanges } from "./recent-changes";
import { Writing } from "./writing";

// The forms bring the text editor, which the Dashboard itself doesn't need.
const CreateRecordDialog = dynamic(
  () => import("./create-record-dialog").then((m) => m.CreateRecordDialog),
  { ssr: false },
);

/** Whether nobody has added anything yet. A template's empty types don't count. */
function hasNoRecords({
  entities,
  relationships,
  loreArticles,
  timelineEvents,
  eras,
  plotlines,
  works,
  quests,
  maps,
}: ProjectSummaryCounts): boolean {
  return [
    ...Object.values(entities),
    relationships,
    loreArticles,
    timelineEvents,
    eras,
    plotlines,
    works,
    quests,
    maps,
  ].every((count) => !count);
}

/**
 * What an author sees first in a world: how much there is, how the writing is
 * going, the last changes, and what may need work.
 */
export function AuthorDashboard() {
  const { project } = useProject();
  const { canAuthor } = useWorldAccess();
  const hasQuests = useQuestsAvailable(project.slug, project.kind);
  const [creating, setCreating] = useState<NewRecord | null>(null);
  const {
    data: summary,
    error,
    retry,
  } = useRequest(
    useCallback(
      () => api<ProjectSummaryResponse>(`/projects/${project.slug}/summary`),
      [project.slug],
    ),
    "Couldn't load the world's figures.",
    { refreshOnWriteTo: project.slug },
  );

  const isEmpty = summary !== null && hasNoRecords(summary.counts);

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="pb-2">
        <DashboardHeader hasQuests={hasQuests} onNewRecord={setCreating} />
      </div>
      {summary && !isEmpty && (
        <>
          <CountTiles
            projectSlug={project.slug}
            counts={summary.counts}
            hasQuests={hasQuests}
          />
          {summary.writing && (
            <Writing
              projectSlug={project.slug}
              writing={summary.writing}
              works={summary.counts.works}
            />
          )}
        </>
      )}
      {!summary && error && <LoadFailure message={error} onRetry={retry} />}
      {!summary && !error && (
        <div role="status" className="space-y-4">
          <span className="sr-only">Loading the Dashboard</span>
          <CountTileSkeletons />
          <Skeleton className="h-36" />
        </div>
      )}
      {isEmpty &&
        (canAuthor ? (
          <GettingStarted
            projectSlug={project.slug}
            onNewRecord={setCreating}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            This world has no records yet.
          </p>
        ))}
      {!isEmpty && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <RecentChanges projectSlug={project.slug} />
          {/* Everything it lists is fixed by editing, which needs an author.
              It checks the whole world, which waits for the figures above. */}
          {canAuthor && (summary || error) && (
            <NeedsAttention
              projectSlug={project.slug}
              attention={summary?.attention ?? null}
            />
          )}
        </div>
      )}
      {creating && (
        <CreateRecordDialog
          record={creating}
          onClose={() => setCreating(null)}
        />
      )}
    </div>
  );
}
