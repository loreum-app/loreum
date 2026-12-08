"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import type { GalaxyEntity, GalaxyPayload } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { GalaxyFallbackNote } from "@/components/galaxy/galaxy-fallback-note";
import { GalaxyView } from "@/components/galaxy/galaxy-view";
import {
  GalaxyViewToggle,
  readAddressView,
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
 * with the list after it, or the list alone with `?view=list` or on a device
 * without WebGL. The page is cached and served to every reader, so the view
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
  payload: GalaxyPayload;
  worldSlug: string;
  /** The server-rendered relationship list, with the page's header. */
  list: React.ReactNode;
}) {
  const addressView = useSyncExternalStore(
    noSubscription,
    readAddressView,
    serverView,
  );
  const webgl = useSyncExternalStore(noSubscription, detectWebGL, serverWebGL);
  const [chosenView, setChosenView] = useState<GalaxyViewName | null>(null);
  const view = chosenView ?? addressView;

  // A server page can't hand a function to a client component, so the
  // wrapper builds the article links itself.
  const entityHref = useCallback(
    (entity: GalaxyEntity) => `/worlds/${worldSlug}/entities/${entity.slug}`,
    [worldSlug],
  );

  const showView = (next: GalaxyViewName) => {
    setChosenView(next);
    writeAddressView(next);
  };
  const toggle = <GalaxyViewToggle view={view} onChange={showView} />;
  const listSection = <section aria-label="Relationship list">{list}</section>;

  if (!webgl) {
    return (
      <WikiPageColumn>
        <GalaxyFallbackNote />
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
      {/* The site header (3.5 rem) and the wiki menu bar (2.75 rem) stay above the map. */}
      <div className="h-[calc(100svh-6.25rem)]">
        <GalaxyView
          payload={payload}
          audience="wiki"
          entityHref={entityHref}
          list={
            // Shown only when the scene loses its WebGL context for good; the
            // list already follows the map, so this offers the list view.
            <Button variant="outline" onClick={() => showView("list")}>
              Show the list
            </Button>
          }
          toolbar={toggle}
        />
      </div>
      <WikiPageColumn>{listSection}</WikiPageColumn>
    </>
  );
}
