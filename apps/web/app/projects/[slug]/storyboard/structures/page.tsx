"use client";

import { useState } from "react";
import Link from "next/link";
import { ListTree, Pencil, Trash2 } from "lucide-react";
import type { PlotStructure } from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@loreum/ui/collapsible";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { LoadFailure } from "@/components/load-failure";
import { EmptyList } from "@/components/storyboard/rows";
import { StructureBeats } from "@/components/storyboard/structure-beats";
import { StructureEditor } from "@/components/storyboard/structure-editor";
import { useStoryboardNotices } from "@/components/storyboard/storyboard-notices";
import { ListHeader } from "@/components/workspace/entity-list";
import {
  deleteStructure,
  newPlotlineHref,
  useOwnStructures,
} from "@/lib/plotlines/structures";
import { WhenWritable } from "@/lib/project-context";
import { confirmNavigation } from "@/lib/unsaved-changes";
import { useRouteParams } from "@/lib/use-route-params";

const byName = (a: PlotStructure, b: PlotStructure) =>
  a.name.localeCompare(b.name);

export default function PlotStructuresPage() {
  const { slug } = useRouteParams<{ slug: string }>();
  const { offerUndo } = useStoryboardNotices();
  const { own, setOwn, error, retry } = useOwnStructures(slug);
  const [editing, setEditing] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PlotStructure | null>(
    null,
  );

  if (error) return <LoadFailure message={error} onRetry={retry} />;
  if (!own) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const { id, name } = pendingDelete;
    const historyEntryId = await deleteStructure(slug, id);
    setOwn((list) => list && list.filter((s) => s.id !== id));
    if (historyEntryId) {
      offerUndo({ message: `Deleted ${name}.`, historyEntryId });
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow="Storyboard"
        title="Your plot structures"
        description="The structures you saved in this world. Changing one leaves the plotlines you started from it as they are."
        count={own.length}
      />
      <div className="mt-8">
        {own.length ? (
          <ul className="space-y-3">
            {own.map((structure) => (
              <li key={structure.id} className="rounded-xl border bg-card p-4">
                {editing === structure.id ? (
                  <StructureEditor
                    projectSlug={slug}
                    structure={structure}
                    onSaved={(saved) => {
                      setOwn(
                        (list) =>
                          list &&
                          list
                            .map((s) => (s.id === saved.id ? saved : s))
                            .sort(byName),
                      );
                      setEditing(null);
                    }}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <StructureSummary
                    projectSlug={slug}
                    structure={structure}
                    onEdit={() =>
                      confirmNavigation(() => setEditing(structure.id))
                    }
                    onDelete={() => setPendingDelete(structure)}
                  />
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyList
            icon={ListTree}
            title="No structures of your own yet"
            hint="Open a plotline and choose Save as a structure to use its plot points again."
          />
        )}
      </div>
      <ConfirmDeleteDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={`Delete ${pendingDelete?.name ?? ""}?`}
        description="Plotlines you already started from it keep their plot points."
        confirmLabel="Delete structure"
        onConfirm={confirmDelete}
      />
    </div>
  );
}

function StructureSummary({
  projectSlug,
  structure,
  onEdit,
  onDelete,
}: {
  projectSlug: string;
  structure: PlotStructure;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { beats, description, id, name } = structure;
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold [overflow-wrap:anywhere]">{name}</h2>
          {description && (
            <p className="mt-1 max-w-[65ch] text-sm whitespace-pre-line text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        <WhenWritable>
          <div className="flex flex-wrap gap-2">
            <Link
              href={newPlotlineHref(projectSlug, id)}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Start a plotline
            </Link>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Edit ${name}`}
              onClick={onEdit}
            >
              <Pencil />
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Delete ${name}`}
              className="text-muted-foreground hover:text-destructive"
              onClick={onDelete}
            >
              <Trash2 />
              Delete
            </Button>
          </div>
        </WhenWritable>
      </div>
      <Collapsible className="mt-2">
        <CollapsibleTrigger className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          {beats.length} {beats.length === 1 ? "plot point" : "plot points"}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="pt-3">
            <StructureBeats beats={beats} />
          </div>
        </CollapsibleContent>
      </Collapsible>
    </>
  );
}
