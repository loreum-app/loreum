import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPortraitQueue, MAP_PORTRAIT_LIMITS } from "./portrait-queue";

/** The API's image tier (THROTTLE_TIERS.images in apps/api), per IP. */
const API_IMAGE_TIER = { second: 60, tenSeconds: 300, minute: 1200 };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const map = {};

const urls = (count: number) =>
  Array.from({ length: count }, (_, i) => `https://api.example/images/${i}`);

/** The most starts that fall within any window of `ms` milliseconds. */
function busiest(starts: number[], ms: number): number {
  let most = 0;
  for (const from of starts) {
    most = Math.max(
      most,
      starts.filter((t) => t >= from && t < from + ms).length,
    );
  }
  return most;
}

describe("portrait queue", () => {
  it("loads every portrait of a 600-portrait map without passing the API's image limits", async () => {
    const starts: number[] = [];
    const queue = createPortraitQueue(async (url) => {
      starts.push(Date.now());
      return url;
    }, MAP_PORTRAIT_LIMITS);

    const all = Promise.all(urls(600).map((url) => queue.request(url, 1, map)));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await all).toEqual(urls(600));
    const load = {
      second: busiest(starts, 1000),
      tenSeconds: busiest(starts, 10_000),
      minute: busiest(starts, 60_000),
    };
    expect(load).toEqual({ second: 40, tenSeconds: 200, minute: 600 });
    expect(load.second).toBeLessThan(API_IMAGE_TIER.second);
    expect(load.tenSeconds).toBeLessThan(API_IMAGE_TIER.tenSeconds);
    expect(load.minute).toBeLessThan(API_IMAGE_TIER.minute);
  });

  it("keeps at most six portraits loading at once", async () => {
    const pending: Array<() => void> = [];
    let inFlight = 0;
    let mostInFlight = 0;
    const queue = createPortraitQueue(
      (url) =>
        new Promise<string>((resolve) => {
          inFlight++;
          mostInFlight = Math.max(mostInFlight, inFlight);
          pending.push(() => {
            inFlight--;
            resolve(url);
          });
        }),
      MAP_PORTRAIT_LIMITS,
    );

    let finished = 0;
    const all = Promise.all(
      urls(20).map((url) =>
        queue.request(url, 1, map).finally(() => finished++),
      ),
    );
    while (finished < 20) {
      await vi.advanceTimersByTimeAsync(10);
      pending.splice(0).forEach((finish) => finish());
    }

    expect(await all).toEqual(urls(20));
    expect(mostInFlight).toBe(6);
  });

  it("loads the portraits of the most connected nodes first", async () => {
    const order: string[] = [];
    const queue = createPortraitQueue(
      async (url) => {
        order.push(url);
        return url;
      },
      { concurrency: 1, windows: [] },
    );

    void queue.request("first-asked", 1, map);
    void queue.request("small", 2, map);
    void queue.request("large", 9, map);
    void queue.request("medium", 5, map);
    await vi.advanceTimersByTimeAsync(0);

    expect(order).toEqual(["first-asked", "large", "medium", "small"]);
  });

  it("asks once for a portrait that several nodes request", async () => {
    const load = vi.fn(async (url: string) => url);
    const queue = createPortraitQueue(load, MAP_PORTRAIT_LIMITS);

    const [a, b] = await Promise.all([
      queue.request("https://api.example/images/1", 1, map),
      queue.request("https://api.example/images/1", 3, map),
    ]);

    expect([a, b]).toEqual([
      "https://api.example/images/1",
      "https://api.example/images/1",
    ]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("tries a failed portrait again when it is asked for again", async () => {
    const load = vi
      .fn<(url: string) => Promise<string | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("portrait");
    const queue = createPortraitQueue(load, MAP_PORTRAIT_LIMITS);

    const first = await queue.request("https://api.example/images/1", 1, map);
    const second = await queue.request("https://api.example/images/1", 1, map);

    expect([first, second]).toEqual([null, "portrait"]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("starts none of a closed map's waiting portraits, and leaves no timer behind", async () => {
    const started: string[] = [];
    const queue = createPortraitQueue(
      async (url) => {
        started.push(url);
        return url;
      },
      { concurrency: 6, windows: [{ ms: 1000, max: 2 }] },
    );
    const closedMap = {};

    const answers = Promise.all(
      urls(5).map((url) => queue.request(url, 1, closedMap)),
    );
    await vi.advanceTimersByTimeAsync(0);
    queue.cancel(closedMap);
    await vi.advanceTimersByTimeAsync(5000);

    expect(started).toEqual(urls(2));
    expect(await answers).toEqual([...urls(2), null, null, null]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps loading a portrait that another open map still wants", async () => {
    const queue = createPortraitQueue(async (url) => url, {
      concurrency: 1,
      windows: [{ ms: 1000, max: 1 }],
    });
    const closedMap = {};
    const openMap = {};
    const url = "https://api.example/images/shared";

    void queue.request("https://api.example/images/first", 1, closedMap);
    const closed = queue.request(url, 1, closedMap);
    const open = queue.request(url, 1, openMap);
    queue.cancel(closedMap);
    await vi.advanceTimersByTimeAsync(2000);

    expect([await closed, await open]).toEqual([url, url]);
  });

  it("keeps only the most recently used portraits, loading an older one again", async () => {
    const load = vi.fn(async (url: string) => url);
    const queue = createPortraitQueue(load, { concurrency: 6, windows: [] }, 3);
    const [a, b, c, d] = urls(4) as [string, string, string, string];

    for (const url of [a, b, c, a, d]) await queue.request(url, 1, map);
    load.mockClear();
    for (const url of [a, c, d, b]) await queue.request(url, 1, map);

    // a was used again before d arrived, so b, the oldest, made way.
    expect(load.mock.calls).toEqual([[b]]);
  });
});
