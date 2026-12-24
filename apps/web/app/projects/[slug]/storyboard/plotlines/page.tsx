"use client";

import Link from "next/link";
import { useRouteParams } from "@/lib/use-route-params";
import { useWorldReadOnly } from "@/lib/project-context";
import { Milestone, Plus } from "lucide-react";
import { buttonVariants } from "@loreum/ui/button";
import { newPlotlineHref, structuresHref } from "@/lib/plotlines/structures";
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
    <Link href={newPlotlineHref(params.slug)} className={buttonVariants()}>
      <Plus />
      New plotline
    </Link>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow="Storyboard"
        title="Plotlines"
        description="Story arcs and subplots, each with its beats in order."
        count={lists.plotlines.length}
        actions={
          <>
            <Link
              href={structuresHref(params.slug)}
              className={buttonVariants({ variant: "outline" })}
            >
              Your structures
            </Link>
            {!readOnly && newPlotline}
          </>
        }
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
    </div>
  );
}
