"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { GalaxyEntity, GalaxyPayload } from "@loreum/types";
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
import { cn } from "@/lib/utils";

const noSubscription = () => () => {};
// The server can't see the address or the device, so it renders the map view
// with the list after it; the browser switches after hydrating.
const serverView = (): GalaxyViewName => "map";
const serverWebGL = () => true;

/**
 * The wiki's relationships page below the wiki header: the full-screen map
 * with the list after it, or the list alone with `?view=list`. On a device
 * without WebGL, or once the map has lost its WebGL context for good, the
 * list shows with a note. The page is cached and served to every reader, so the view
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
  // Set when the scene loses its WebGL context for good.
  const [mapLost, setMapLost] = useState(false);
  const view = chosenView ?? addressView;

  // While the map fills the view, the browser skips drawing the list after
  // it. The map's labels move on every frame, and each move makes the
  // browser update the whole page; with a list of a thousand relationships
  // that update took most of each frame. The list stays in the page, with
  // the height it last had, and is drawn again as soon as the reader scrolls.
  const mapArea = useRef<HTMLDivElement>(null);
  const [mapFillsView, setMapFillsView] = useState(false);
  const mapShown = webgl && !mapLost && view === "map";
  useEffect(() => {
    const area = mapArea.current;
    if (!mapShown || !area || typeof IntersectionObserver === "undefined") {
      setMapFillsView(false);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setMapFillsView((entry?.intersectionRatio ?? 0) >= 1),
      { threshold: 1 },
    );
    observer.observe(area);
    return () => observer.disconnect();
  }, [mapShown]);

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

  if (!webgl || mapLost) {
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
      <div
        ref={mapArea}
        className="h-[calc(100svh-var(--app-bar-height)-var(--wiki-bar-height))]"
      >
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
      <WikiPageColumn>
        <section
          aria-label="Relationship list"
          data-offscreen={mapFillsView || undefined}
          className={cn(
            "[contain-intrinsic-size:auto_none]",
            mapFillsView && "[content-visibility:hidden]",
          )}
        >
          {list}
        </section>
      </WikiPageColumn>
    </>
  );
}
