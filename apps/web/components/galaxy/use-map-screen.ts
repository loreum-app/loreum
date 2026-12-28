import { useLayoutEffect, useState, type RefObject } from "react";
import { useMediaQuery } from "@/components/timeline-chart/browser-hooks";
import { useIsMobile } from "@/hooks/use-mobile";

/**
 * A screen too short for the map's desktop panels, such as a phone on its
 * side or a low window on a small laptop. A phone held upright doesn't count
 * even while its keyboard shortens the page, since the layout would then
 * change under the field being typed in.
 */
export const SHORT_SCREEN =
  "(max-height: 500px) and (max-width: 1366px) and (orientation: landscape)";

/**
 * The desktop layout needs this much width, in px, for the browser and the
 * details with the map between them, and for the top bar in one row. The
 * workspace's sidebar can leave a tablet less.
 */
export const DESKTOP_MAP_WIDTH = 960;

/** Which of the map's layouts fits the window. */
export type MapScreen = "desktop" | "phone" | "short";

/**
 * The layout for the window and for the map's own width. In full screen the
 * map keeps the layout it had: it only hides the controls, and a change of
 * layout would draw the scene from the start.
 */
export function useMapScreen(
  container: RefObject<HTMLElement | null>,
  fullScreen: boolean,
): MapScreen {
  const narrow = useIsMobile();
  const short = useMediaQuery(SHORT_SCREEN);
  // Unknown until the map is measured, before the browser first paints it.
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    const element = container.current;
    if (!element || fullScreen) return;
    const measure = () => {
      const width = element.clientWidth;
      if (width > 0) setTight(width < DESKTOP_MAP_WIDTH);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [container, fullScreen]);
  if (short) return "short";
  return narrow || tight ? "phone" : "desktop";
}
