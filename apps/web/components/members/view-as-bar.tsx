"use client";

import { Eye } from "lucide-react";
import type { MyWorldMembership } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { stopViewingAs } from "@/lib/view-as";

/**
 * Shown across the top of the workspace while an author views the world as
 * one of its players: who they are viewing as, with that player's
 * characters, and Stop. The API refuses every write meanwhile.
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
    <div
      role="status"
      className="flex shrink-0 items-center gap-3 border-b border-signal/40 bg-signal/10 px-4 py-2 text-sm"
    >
      <Eye aria-hidden className="size-4 text-signal" />
      <span className="min-w-0 flex-1 truncate">
        Viewing as <span className="font-medium">{viewingAs.name}</span>
        {playing && ` (${playing})`}
      </span>
      <Button
        size="sm"
        variant="outline"
        onClick={() => stopViewingAs(projectSlug)}
      >
        Stop
      </Button>
    </div>
  );
}
