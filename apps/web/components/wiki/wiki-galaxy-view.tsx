"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import type { GalaxyEntity, GalaxyPayload } from "@loreum/types";
import { GalaxyFallbackNote } from "@/components/galaxy/galaxy-fallback-note";
import { GalaxyView } from "@/components/galaxy/galaxy-view";
import {
  GalaxyViewToggle,
  readAddressView,
  subscribeToAddressView,
  writeAddressView,
} from "@/components/galaxy/galaxy-view-toggle";
import type { GalaxyView as GalaxyViewName } from "@/lib/galaxy/url-state";
import { detectWebGL } from "@/lib/galaxy/webgl";
import { WikiPageColumn } from "./page-column";

const noSubscription = () => () => {};
// The server can't see the address or the device, so it renders the map view
// with the list after it; the browser switches after hydrating.
const serverView = (): GalaxyViewName => "map";
const serverWebGL = () => true;

/**
 * The wiki's relationships page below the wiki header: the full-screen map
 * with the list after it, or the list alone with `?view=list`. On a device
 * without WebGL, when the map's data failed to load (no payload), or once the
 * map has lost its WebGL context for good, the list shows with a note. The page is cached and served to every reader, so the view
 * is read from the address in the browser, never on the server.
 *
 * In list view the list is the page's article, so the wiki menu bar offers
 * its sections on a phone. The map view's list is left out of that menu,
 * where the sections would describe a list the reader can't see.
 */
export function WikiGalaxyView({
  payload,
  worldSlug,
  list,
}: {
  /** Null when the map's data failed to load. */
  payload: GalaxyPayload | null;
  worldSlug: string;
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

  const toggle = <GalaxyViewToggle view={view} onChange={writeAddressView} />;
  const listSection = <section aria-label="Relationship list">{list}</section>;

  if (!webgl || mapLost || payload === null) {
    return (
      <WikiPageColumn>
        <GalaxyFallbackNote reason={webgl ? "lost" : "unsupported"} />
        <div data-wiki-article className="mt-6">
          {listSection}
        </div>
      </WikiPageColumn>
    );
  }

  if (view === "list") {
    return (
      <WikiPageColumn>
        <div className="mb-6 flex justify-end">{toggle}</div>
        <div data-wiki-article>{listSection}</div>
      </WikiPageColumn>
    );
  }

  return (
    <>
      {/* The map fills the viewport below the site's app bar and the wiki menu bar. */}
      <div className="h-[calc(100svh-var(--app-bar-height)-var(--wiki-bar-height))]">
        <GalaxyView
          payload={payload}
          audience="wiki"
          entityHref={entityHref}
          // The list already follows the map, and when the map is lost for
          // good this page shows the list with the note itself.
          list={null}
          toolbar={toggle}
          onMapLost={() => setMapLost(true)}
        />
      </div>
      <WikiPageColumn>{listSection}</WikiPageColumn>
    </>
  );
}
