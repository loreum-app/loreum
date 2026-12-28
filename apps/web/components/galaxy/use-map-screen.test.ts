import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { installScreen } from "./test-helpers";
import {
  useFittingMapScreen,
  useMapScreen,
  type MapScreen,
} from "./use-map-screen";

/** A map of this width; jsdom does no layout, so the test sets it. */
function mapOf(width: number) {
  const map = document.createElement("div");
  const size = { width };
  Object.defineProperty(map, "clientWidth", { get: () => size.width });
  return { map, size };
}

/** Every layout the hook gives, in order, without repeats. */
function followLayouts(map: HTMLElement) {
  const layouts: MapScreen[] = [];
  const hook = renderHook(
    ({ fullScreen }) => {
      const layout = useMapScreen(useFittingMapScreen(map), fullScreen);
      if (layouts.at(-1) !== layout) layouts.push(layout);
    },
    { initialProps: { fullScreen: false } },
  );
  return {
    layouts,
    /** The map's own state, which changes before the browser follows. */
    setFullScreen: (fullScreen: boolean) => hook.rerender({ fullScreen }),
  };
}

function layoutFor(
  screen: { width: number; height: number },
  mapWidth = screen.width,
) {
  installScreen(screen);
  return followLayouts(mapOf(mapWidth).map).layouts;
}

/** The browser shows this element full screen, or none. */
function browserShows(element: Element | null) {
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    value: element,
  });
  act(() => {
    document.dispatchEvent(new Event("fullscreenchange"));
  });
}

afterEach(() => {
  Reflect.deleteProperty(document, "fullscreenElement");
});

describe("useMapScreen", () => {
  it.each<[string, number, number, MapScreen]>([
    ["a phone held upright", 390, 844, "phone"],
    ["an upright phone with its keyboard open", 390, 450, "phone"],
    ["an upright phone with a tall keyboard open", 390, 380, "phone"],
    ["a large upright phone with a tall keyboard open", 440, 400, "phone"],
    ["the smallest phone on its side", 568, 320, "short"],
    ["a large phone on its side", 844, 390, "short"],
    ["a phone on its side", 740, 360, "short"],
    ["a small phone on its side", 667, 375, "short"],
    ["a tablet held upright", 820, 1180, "phone"],
    ["a tablet on its side", 1024, 768, "desktop"],
    ["a low window as wide as a small laptop", 1366, 500, "short"],
    ["a window just tall enough for the panels", 1366, 501, "desktop"],
    ["a low window on a large screen", 1367, 500, "desktop"],
  ])("gives %s (%i by %i) the %s layout", (_, width, height, layout) => {
    expect(layoutFor({ width, height })).toEqual([layout]);
  });

  it("gives a tablet on its side the phone layout only while the sidebar leaves the map too little width", () => {
    const tablet = { width: 1180, height: 820 };
    expect(layoutFor(tablet, 924)).toEqual(["phone"]);
    expect(layoutFor(tablet, 1180)).toEqual(["desktop"]);
  });

  describe("in full screen", () => {
    const tablet = { width: 1180, height: 820 };

    it.each(["with the map's own control", "from the browser"])(
      "keeps a tablet's phone layout until the sidebar is back, when the reader leaves %s",
      (way) => {
        installScreen(tablet);
        const { map, size } = mapOf(924);
        const { layouts, setFullScreen } = followLayouts(map);

        setFullScreen(true);
        size.width = 1180;
        browserShows(map);
        // The map's control changes its state while the browser still shows
        // the map full screen. The browser's own exit is over before the
        // map's state follows it.
        if (way === "with the map's own control") {
          setFullScreen(false);
          size.width = 924;
          browserShows(null);
        } else {
          size.width = 924;
          browserShows(null);
          setFullScreen(false);
        }

        expect(layouts).toEqual(["phone"]);
      },
    );

    it("keeps a low window's layout on the whole screen", () => {
      const low = { width: 1200, height: 480 };
      const resize = installScreen(low);
      const { map, size } = mapOf(1200);
      const { layouts, setFullScreen } = followLayouts(map);

      setFullScreen(true);
      size.width = 1920;
      act(() => resize({ width: 1920, height: 1080 }));
      browserShows(map);
      setFullScreen(false);
      size.width = 1200;
      act(() => resize(low));
      browserShows(null);

      expect(layouts).toEqual(["short"]);
    });

    it("follows a phone that is turned", () => {
      const resize = installScreen({ width: 844, height: 390 });
      const { map, size } = mapOf(844);
      const { layouts, setFullScreen } = followLayouts(map);

      setFullScreen(true);
      browserShows(map);
      size.width = 390;
      act(() => resize({ width: 390, height: 844 }));

      expect(layouts).toEqual(["short", "phone"]);
    });

    it("gives a tablet turned upright the phone layout, which fits it", () => {
      const resize = installScreen(tablet);
      const { map, size } = mapOf(1180);
      const { layouts, setFullScreen } = followLayouts(map);

      setFullScreen(true);
      browserShows(map);
      size.width = 820;
      act(() => resize({ width: 820, height: 1180 }));
      // jsdom has no ResizeObserver, so the next render reads the width.
      setFullScreen(true);

      expect(layouts).toEqual(["desktop", "phone"]);
    });
  });
});
