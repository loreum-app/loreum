"use client";

import { Eye } from "lucide-react";
import type { MyWorldMembership } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { playedAtTable } from "@/lib/members";
import { confirmNavigation } from "@/lib/unsaved-changes";
import { stopViewingAs } from "@/lib/view-as-actions";
import { ViewAsPoint } from "./view-as-point";

/**
 * Shown across the top of the workspace while an author views the world as
 * one of its players: who they are viewing as, with that player's
 * characters, at which point in a tabletop world's story, and Stop. The workspace shows the controls the player has, and
 * the API refuses every write meanwhile.
 */
export function ViewAsBar({
  projectSlug,
  membership,
}: {
  projectSlug: string;
  membership: MyWorldMembership;
}) {
  const { viewingAs, characters } = membership;
  if (!viewingAs) return null;
  const playing = characters.map((c) => c.name).join(", ");
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-signal/40 bg-signal/10 px-4 py-2 text-sm">
      <Eye aria-hidden className="size-4 text-signal" />
      <span role="status" className="min-w-0 flex-[1_1_12rem]">
        Viewing as <span className="font-medium">{viewingAs.name}</span>
        {playing && ` (${playing})`}. Nothing you do here is saved.
      </span>
      {playedAtTable(membership.world.kind) && (
        <ViewAsPoint projectSlug={projectSlug} />
      )}
      <Button
        size="sm"
        variant="outline"
        onClick={() => confirmNavigation(() => void stopViewingAs(projectSlug))}
      >
        Stop
      </Button>
    </div>
  );
}
