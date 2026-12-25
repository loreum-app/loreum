"use client";

import type { FamilyTreePayload } from "@loreum/types";
import { FamilyTreeView } from "@/components/family-tree/family-tree-view";

/** The wiki's family tree, filling the window below the site's two bars. */
export function WikiFamilyTree({
  payload,
  worldSlug,
}: {
  payload: FamilyTreePayload;
  worldSlug: string;
}) {
  return (
    <div className="h-[calc(100svh-var(--app-bar-height)-var(--wiki-bar-height))] overflow-hidden">
      <FamilyTreeView
        payload={payload}
        pathname={`/worlds/${worldSlug}/relationships/family`}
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
