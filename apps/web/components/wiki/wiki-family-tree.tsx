"use client";

import { useCallback } from "react";
import type { FamilyTreePayload } from "@loreum/types";
import { FamilyTreeView } from "@/components/family-tree/family-tree-view";
import { loadPerson } from "@/lib/family-tree/api";

/** The wiki's family tree, filling the window below the site's two bars. */
export function WikiFamilyTree({
  payload,
  worldSlug,
}: {
  payload: FamilyTreePayload;
  worldSlug: string;
}) {
  const findPerson = useCallback(
    (slug: string) => loadPerson(`/worlds/${worldSlug}`, slug),
    [worldSlug],
  );
  return (
    <div className="h-[calc(100svh-var(--app-bar-height)-var(--wiki-bar-height))] overflow-hidden">
      <FamilyTreeView
        payload={payload}
        pathname={`/worlds/${worldSlug}/relationships/family`}
        findPerson={findPerson}
        personHref={({ slug }) => `/worlds/${worldSlug}/entities/${slug}`}
        empty={
          <p className="py-24 text-center text-muted-foreground">
            No families are recorded yet.
          </p>
        }
      />
    </div>
  );
}
