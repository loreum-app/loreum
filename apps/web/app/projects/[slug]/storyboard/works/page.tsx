"use client";

import { useState } from "react";
import { useRouteParams } from "@/lib/use-route-params";
import { useWorldReadOnly } from "@/lib/project-context";
import { BookOpen, Plus } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { CreateWorkDialog } from "@/components/dialogs/create-work-dialog";
import { LoadFailure } from "@/components/load-failure";
import { ListHeader } from "@/components/workspace/entity-list";
import {
  EmptyList,
  useStoryboardLists,
  WorkRows,
} from "@/components/storyboard/rows";

export default function WorksPage() {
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

  const newWork = (
    <Button onClick={() => setDialogOpen(true)}>
      <Plus />
      New work
    </Button>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow="Storyboard"
        title="Works"
        description="Books, screenplays, and other works, with their chapters, scenes, and manuscript."
        count={lists.works.length}
        actions={readOnly ? undefined : newWork}
      />
      <div className="mt-8">
        {lists.works.length ? (
          <WorkRows projectSlug={params.slug} works={lists.works} />
        ) : (
          <EmptyList
            icon={BookOpen}
            title="No works yet"
            hint="Create a work to organize chapters and scenes and write them here."
            action={newWork}
          />
        )}
      </div>
      <CreateWorkDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        projectSlug={params.slug}
        onCreated={(work) => {
          lists.setWorks((prev) =>
            [...prev, work].sort((a, b) => a.releaseOrder - b.releaseOrder),
          );
          setDialogOpen(false);
        }}
      />
    </div>
  );
}
