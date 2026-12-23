"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouteParams } from "@/lib/use-route-params";
import { useWorldReadOnly } from "@/lib/project-context";
import { BookOpen, Milestone, Plus } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { formatWords } from "@/lib/storyboard";
import { CreatePlotlineDialog } from "@/components/dialogs/create-plotline-dialog";
import { CreateWorkDialog } from "@/components/dialogs/create-work-dialog";
import { LoadFailure } from "@/components/load-failure";
import { ListHeader } from "@/components/workspace/entity-list";
import { WorkspaceSection } from "@/components/workspace/section";
import {
  EmptyList,
  PlotlineRows,
  useStoryboardLists,
  WorkRows,
} from "@/components/storyboard/rows";

export default function StoryboardPage() {
  const params = useRouteParams<{ slug: string }>();
  const readOnly = useWorldReadOnly();
  const lists = useStoryboardLists(params.slug);
  const [plotlineDialogOpen, setPlotlineDialogOpen] = useState(false);
  const [workDialogOpen, setWorkDialogOpen] = useState(false);

  if (lists.loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }
  if (lists.error) {
    return <LoadFailure message={lists.error} onRetry={lists.retry} />;
  }

  const words = lists.works.reduce((sum, w) => sum + (w.wordCount ?? 0), 0);
  const newWork = (
    <Button onClick={() => setWorkDialogOpen(true)}>
      <Plus />
      New work
    </Button>
  );
  const newPlotline = (
    <Button variant="outline" onClick={() => setPlotlineDialogOpen(true)}>
      <Plus />
      New plotline
    </Button>
  );
  const base = `/projects/${params.slug}/storyboard`;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow="Storyboard"
        title="Storyboard"
        description={`Works and their scenes, and the plotlines that run through them. ${formatWords(words)} written so far.`}
        count={lists.works.length + lists.plotlines.length}
        actions={
          readOnly ? undefined : (
            <>
              {newPlotline}
              {newWork}
            </>
          )
        }
      />

      <div className="mt-10 space-y-10">
        <WorkspaceSection
          title="Works"
          icon={BookOpen}
          count={lists.works.length}
          action={
            <Link
              href={`${base}/works`}
              className="text-xs text-muted-foreground hover:text-foreground hover:underline"
            >
              View all
            </Link>
          }
        >
          {lists.works.length ? (
            <WorkRows projectSlug={params.slug} works={lists.works} />
          ) : (
            <EmptyList
              icon={BookOpen}
              title="No works yet"
              hint="A work is a novel, film, TV season, game, or campaign. It holds your scenes and their manuscript."
              action={newWork}
            />
          )}
        </WorkspaceSection>

        <WorkspaceSection
          title="Plotlines"
          icon={Milestone}
          count={lists.plotlines.length}
          action={
            <Link
              href={`${base}/plotlines`}
              className="text-xs text-muted-foreground hover:text-foreground hover:underline"
            >
              View all
            </Link>
          }
        >
          {lists.plotlines.length ? (
            <PlotlineRows
              projectSlug={params.slug}
              plotlines={lists.plotlines}
            />
          ) : (
            <EmptyList
              icon={Milestone}
              title="No plotlines yet"
              hint="A plotline is an arc told across scenes, with its beats as plot points."
              action={newPlotline}
            />
          )}
        </WorkspaceSection>
      </div>

      <CreatePlotlineDialog
        open={plotlineDialogOpen}
        onOpenChange={setPlotlineDialogOpen}
        projectSlug={params.slug}
        onCreated={(plotline) => {
          lists.setPlotlines((prev) => [...prev, plotline]);
          setPlotlineDialogOpen(false);
        }}
      />
      <CreateWorkDialog
        open={workDialogOpen}
        onOpenChange={setWorkDialogOpen}
        projectSlug={params.slug}
        onCreated={(work) => {
          lists.setWorks((prev) =>
            [...prev, work].sort((a, b) => a.releaseOrder - b.releaseOrder),
          );
          setWorkDialogOpen(false);
        }}
      />
    </div>
  );
}
