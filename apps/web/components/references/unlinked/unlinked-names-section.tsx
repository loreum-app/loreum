"use client";

import { useState } from "react";
import type { ReferenceTargetModel, UnlinkedNamePlaces } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Link2Off } from "lucide-react";
import { WorkspaceSection } from "@/components/workspace/section";
import { useMembership } from "@/lib/members";
import { useWorldReadOnly } from "@/lib/project-context";
import { counted } from "./counted";
import { UnlinkedPlaceList } from "./place-list";

/**
 * On a record's page: where other texts name it without a link, and the names
 * in its own texts without one. Only for authors who may edit. It searches when asked, because
 * the search reads every text of the world.
 */
export function UnlinkedNamesSection({
  projectSlug,
  target,
  onChanged,
}: {
  projectSlug: string;
  target: { model: ReferenceTargetModel; id: string; name: string };
  /** Texts changed: this record's own, or others that link to it now. */
  onChanged: () => void;
}) {
  const membership = useMembership();
  const readOnly = useWorldReadOnly();
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<UnlinkedNamePlaces | null>(null);
  // A player may edit their own character, and still finds no names here.
  if (readOnly || membership?.role === "PLAYER") return null;

  return (
    <WorkspaceSection
      title="Names without a link"
      icon={Link2Off}
      action={
        !open && (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            Search the texts
          </Button>
        )
      }
    >
      {open ? (
        <div className="space-y-8">
          <div>
            <h3 className="mb-3 text-sm font-medium">
              {found?.total
                ? `Mentioned but not linked in ${counted(found.records, "text")}`
                : "Mentioned but not linked"}
            </h3>
            <UnlinkedPlaceList
              projectSlug={projectSlug}
              query={{ target }}
              onLoaded={setFound}
              onChanged={onChanged}
            />
          </div>
          <div>
            <h3 className="mb-3 text-sm font-medium">
              Other names in this record&apos;s texts
            </h3>
            <UnlinkedPlaceList
              projectSlug={projectSlug}
              query={{ source: { model: target.model, id: target.id } }}
              onChanged={onChanged}
            />
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Find where {target.name} is mentioned without a link, and other names
          in these texts that could be linked.
        </p>
      )}
    </WorkspaceSection>
  );
}
