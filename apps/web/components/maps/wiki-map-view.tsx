"use client";

import type { MapView } from "@loreum/types";
import { MapViewer } from "./map-viewer";

/**
 * A public map below the wiki bar, read-only. A server page can't hand a
 * function to a client component, so this wrapper builds the links.
 */
export function WikiMapView({
  view,
  worldSlug,
}: {
  view: MapView;
  worldSlug: string;
}) {
  return (
    <div className="h-[calc(100svh-var(--app-bar-height)-var(--wiki-bar-height))] overflow-hidden">
      <MapViewer
        view={view}
        entityHref={(slug) =>
          `/worlds/${worldSlug}/entities/${encodeURIComponent(slug)}`
        }
        mapHref={(mapSlug) =>
          `/worlds/${worldSlug}/maps/${encodeURIComponent(mapSlug)}`
        }
      />
    </div>
  );
}
