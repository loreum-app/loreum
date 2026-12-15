import { StrictMode, useEffect, useRef } from "react";
import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createPortraitQueue } from "./portrait-queue";
import { usePortraitRequests } from "./use-portrait-requests";

const urls = Array.from(
  { length: 10 },
  (_, i) => `https://api.example/images/${i}`,
);

/**
 * Asks for every portrait once, the way NodeSprites asks when it adds a
 * node's sprite: its effect runs again on a remount but finds the sprites
 * already there and asks nothing more.
 */
function MapPortraits({
  queue,
  onLoaded,
}: {
  queue: ReturnType<typeof createPortraitQueue<string>>;
  onLoaded: (url: string) => void;
}) {
  const portraits = usePortraitRequests(queue);
  useEffect(() => portraits.listen(onLoaded), [portraits, onLoaded]);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    for (const url of urls) portraits.request(url, 1);
  }, [portraits]);
  return null;
}

describe("a map's portrait requests", () => {
  it("loads every portrait after StrictMode unmounts and remounts the map", async () => {
    // Two at a time, so most are still waiting when the unmount cancels them.
    const queue = createPortraitQueue(async (url: string) => url, {
      concurrency: 2,
      windows: [],
    });
    const onLoaded = vi.fn();

    await act(async () => {
      render(
        <StrictMode>
          <MapPortraits queue={queue} onLoaded={onLoaded} />
        </StrictMode>,
      );
    });

    expect(onLoaded.mock.calls.map(([url]) => url).sort()).toEqual(
      [...urls].sort(),
    );
  });
});
