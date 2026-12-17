"use client";

import { useState } from "react";
import { useRouteParams } from "@/lib/use-route-params";
import { useWorldReadOnly } from "@/lib/project-context";
import { Milestone, Plus } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { CreatePlotlineDialog } from "@/components/dialogs/create-plotline-dialog";
import { LoadFailure } from "@/components/load-failure";
import { ListHeader } from "@/components/workspace/entity-list";
import {
  EmptyList,
  PlotlineRows,
  useStoryboardLists,
} from "@/components/storyboard/rows";

export default function PlotlinesPage() {
  const params = useRouteParams<{ slug: string }>();
  const readOnly = useWorldReadOnly();
  const lists = useStoryboardLists(params.slug);
  const [dialogOpen, setDialogOpen] = useState(false);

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

  const newPlotline = (
    <Button onClick={() => setDialogOpen(true)}>
      <Plus />
      New plotline
    </Button>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow="Storyboard"
        title="Plotlines"
        description="Story arcs and subplots, each with its beats in order."
        count={lists.plotlines.length}
        actions={readOnly ? undefined : newPlotline}
      />
      <div className="mt-8">
        {lists.plotlines.length ? (
          <PlotlineRows projectSlug={params.slug} plotlines={lists.plotlines} />
        ) : (
          <EmptyList
            icon={Milestone}
            title="No plotlines yet"
            hint="Create a plotline to track an arc and its plot points across your works."
            action={newPlotline}
          />
        )}
      </div>
      <CreatePlotlineDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        projectSlug={params.slug}
        onCreated={(plotline) => {
          lists.setPlotlines((prev) => [...prev, plotline]);
          setDialogOpen(false);
        }}
      />
    </div>
  );
}
