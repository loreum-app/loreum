import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mediaFor } from "./test-helpers";
import { useMapScreen, type MapScreen } from "./use-map-screen";

function layoutFor(
  screen: { width: number; height: number },
  mapWidth = screen.width,
) {
  window.matchMedia = mediaFor(screen);
  const map = document.createElement("div");
  Object.defineProperty(map, "clientWidth", { get: () => mapWidth });
  const container = { current: map };
  return renderHook(() => useMapScreen(container, false));
}

describe("useMapScreen", () => {
  it.each<[string, number, number, MapScreen]>([
    ["a phone held upright", 390, 844, "phone"],
    ["an upright phone with its keyboard open", 390, 450, "phone"],
    ["a large phone on its side", 844, 390, "short"],
    ["a phone on its side", 740, 360, "short"],
    ["a small phone on its side", 667, 375, "short"],
    ["a tablet held upright", 820, 1180, "phone"],
    ["a tablet on its side", 1024, 768, "desktop"],
    ["a low window as wide as a small laptop", 1366, 500, "short"],
    ["a window just tall enough for the panels", 1366, 501, "desktop"],
    ["a low window on a large screen", 1367, 500, "desktop"],
  ])("gives %s (%i by %i) the %s layout", (_, width, height, layout) => {
    expect(layoutFor({ width, height }).result.current).toBe(layout);
  });

  it("gives a tablet on its side the phone layout only while the sidebar leaves the map too little width", () => {
    const tablet = { width: 1180, height: 820 };
    expect(layoutFor(tablet, 924).result.current).toBe("phone");
    expect(layoutFor(tablet, 1180).result.current).toBe("desktop");
  });

  it("keeps the layout in full screen, where the map takes the sidebar's width", () => {
    let mapWidth = 924;
    window.matchMedia = mediaFor({ width: 1180, height: 820 });
    const map = document.createElement("div");
    Object.defineProperty(map, "clientWidth", { get: () => mapWidth });
    const container = { current: map };
    const { result, rerender } = renderHook(
      ({ fullScreen }) => useMapScreen(container, fullScreen),
      { initialProps: { fullScreen: false } },
    );
    mapWidth = 1180;
    rerender({ fullScreen: true });
    expect(result.current).toBe("phone");
    rerender({ fullScreen: false });
    expect(result.current).toBe("desktop");
  });
});
