"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import type { GalaxyEntity, GalaxyPayload } from "@loreum/types";
import { GalaxyFallbackNote } from "@/components/galaxy/galaxy-fallback-note";
import { GalaxyView } from "@/components/galaxy/galaxy-view";
import {
  GalaxyViewToggle,
  readAddressView,
  subscribeToAddressView,
  writeAddressView,
} from "@/components/galaxy/galaxy-view-toggle";
import { buttonVariants } from "@loreum/ui/button";
import { familyTreePath } from "@/lib/family-tree/graph";
import type { GalaxyView as GalaxyViewName } from "@/lib/galaxy/url-state";
import { detectWebGL } from "@/lib/galaxy/webgl";
import { cn } from "@/lib/utils";
import { WikiPageColumn } from "./page-column";

const noSubscription = () => () => {};
// The server can't see the address or the device, so it renders the map
// view; the browser switches after hydrating.
const serverView = (): GalaxyViewName => "map";
const serverWebGL = () => true;

/**
 * The wiki's relationships page below the wiki header: the map filling the
 * window, or the list with `?view=list`. The Map / List switch on the map's
 * toolbar and above the list moves between them, so the list is always one
 * step away. On a device without WebGL, when the map's data failed to load
 * (no payload), or once the map has lost its WebGL context for good, the list
 * shows with a note. The page is cached and served to every reader, so the
 * view is read from the address in the browser, never on the server.
 *
 * The list is the page's article only in list view, so the wiki menu bar
 * offers its sections there and none in map view.
 */
export function WikiGalaxyView({
  payload,
  worldSlug,
  hasFamilies = false,
  list,
}: {
  /** Null when the map's data failed to load. */
  payload: GalaxyPayload | null;
  worldSlug: string;
  /** Whether any of the relationships is in the family tree. */
  hasFamilies?: boolean;
  /** The server-rendered relationship list, with the page's header. */
  list: React.ReactNode;
}) {
  // The address holds the view, so Back and Forward switch it too.
  const view = useSyncExternalStore(
    subscribeToAddressView,
    readAddressView,
    serverView,
  );
  const webgl = useSyncExternalStore(noSubscription, detectWebGL, serverWebGL);
  // Set when the scene loses its WebGL context for good.
  const [mapLost, setMapLost] = useState(false);

  // A server page can't hand a function to a client component, so the
  // wrapper builds the article links itself.
  const entityHref = useCallback(
    (entity: GalaxyEntity) => `/worlds/${worldSlug}/entities/${entity.slug}`,
    [worldSlug],
  );

  const familyLink = hasFamilies && (
    <Link
      href={familyTreePath(`/worlds/${worldSlug}`)}
      className={cn(
        buttonVariants({ variant: "outline" }),
        "pointer-coarse:h-11",
      )}
    >
      Family tree
    </Link>
  );
  const toggle = (
    <>
      {familyLink}
      <GalaxyViewToggle view={view} onChange={writeAddressView} />
    </>
  );
  const listSection = <section aria-label="Relationship list">{list}</section>;

  if (!webgl || mapLost || payload === null) {
    return (
      <WikiPageColumn>
        <GalaxyFallbackNote reason={webgl ? "lost" : "unsupported"} />
        {familyLink && (
          <div className="mt-6 flex justify-end">{familyLink}</div>
        )}
        <div data-wiki-article className="mt-6">
          {listSection}
        </div>
      </WikiPageColumn>
    );
  }

  if (view === "list") {
    return (
      <WikiPageColumn>
        <div className="mb-6 flex justify-end gap-2">{toggle}</div>
        <div data-wiki-article>{listSection}</div>
      </WikiPageColumn>
    );
  }

  return (
    // The map fills the viewport below the site's app bar and the wiki menu
    // bar, and the page doesn't scroll past it.
    <div className="h-[calc(100svh-var(--app-bar-height)-var(--wiki-bar-height))] overflow-hidden">
      <GalaxyView
        payload={payload}
        audience="wiki"
        entityHref={entityHref}
        // The list is the other view, and when the map is lost for good
        // this page shows the list with the note itself.
        list={null}
        toolbar={toggle}
        onMapLost={() => setMapLost(true)}
      />
    </div>
  );
}
