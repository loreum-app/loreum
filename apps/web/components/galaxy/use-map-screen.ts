import { useCallback, useState, useSyncExternalStore } from "react";
import { useMediaQuery } from "@/components/timeline-chart/browser-hooks";
import { useIsMobile } from "@/hooks/use-mobile";

/**
 * A screen too short for the map's desktop panels, such as a phone on its
 * side or a low window on a small laptop. A keyboard can shorten the page on
 * an upright phone until it is wider than tall. The layout would then change
 * under the field being typed in, so the least width is above any upright
 * phone's (about 440 px) and below the smallest sideways one's (568 px).
 */
const SHORT_SCREEN =
  "(max-height: 500px) and (min-width: 500px) and (max-width: 1366px) and (orientation: landscape)";

/**
 * The desktop layout needs this much width, in px, for the browser and the
 * details with the map between them, and for the top bar in one row. The
 * workspace's sidebar can leave a tablet less.
 */
const DESKTOP_MAP_WIDTH = 960;

/** Which of the map's layouts is shown. */
export type MapScreen = "desktop" | "phone" | "short";

/**
 * Whether the map is at least this wide, in px, read from the page at each
 * render so that it is never out of date. True while the page has no layout.
 */
export function useMapAtLeast(map: HTMLElement, width: number): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof ResizeObserver === "undefined") return () => {};
      const observer = new ResizeObserver(onChange);
      observer.observe(map);
      return () => observer.disconnect();
    },
    [map],
  );
  return useSyncExternalStore(
    subscribe,
    () => map.clientWidth === 0 || map.clientWidth >= width,
  );
}

function subscribeToFullScreen(onChange: () => void) {
  document.addEventListener("fullscreenchange", onChange);
  return () => document.removeEventListener("fullscreenchange", onChange);
}

/** The layout that fits the window and the map's own width now. */
export function useFittingMapScreen(map: HTMLElement): MapScreen {
  const short = useMediaQuery(SHORT_SCREEN);
  const narrow = useIsMobile();
  const wide = useMapAtLeast(map, DESKTOP_MAP_WIDTH);
  if (short) return "short";
  return narrow || !wide ? "phone" : "desktop";
}

/**
 * The layout to show, given the one that fits. Full screen only hides the
 * controls, so a map that gains room for the desktop layout there keeps the
 * layout it had. A map that stops fitting its layout, such as when a phone is
 * turned, still changes. Full screen lasts until the browser has left it,
 * which is later than the map's own state, since the map is as wide as the
 * screen until then.
 */
export function useMapScreen(
  fitting: MapScreen,
  fullScreen: boolean,
): MapScreen {
  const browserFullScreen = useSyncExternalStore(subscribeToFullScreen, () =>
    Boolean(document.fullscreenElement),
  );
  const [before, setBefore] = useState(fitting);
  if (fullScreen || browserFullScreen) {
    return fitting === "desktop" ? before : fitting;
  }
  if (before !== fitting) setBefore(fitting);
  return fitting;
}
