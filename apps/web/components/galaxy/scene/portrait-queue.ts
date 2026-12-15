/**
 * How many loads may start within `ms` milliseconds.
 */
export interface StartWindow {
  ms: number;
  max: number;
}

export interface PortraitQueueLimits {
  /** Loads running at once. */
  concurrency: number;
  /** Every window applies; a load starts only when all allow it. */
  windows: StartWindow[];
}

/**
 * The relationship map's share of the API's per-IP image limits
 * (THROTTLE_TIERS.images: 60 a second, 300 in 10 seconds, 1,200 a minute).
 * A large world has hundreds of portraits, which the browser would otherwise
 * request at once and which the API would partly refuse. About a third of
 * each limit is left for the page's other images, such as the entity panel's
 * thumbnails. Portraits the browser has cached still count, because the page
 * cannot tell them apart before loading.
 */
export const MAP_PORTRAIT_LIMITS: PortraitQueueLimits = {
  concurrency: 6,
  windows: [
    { ms: 1000, max: 40 },
    { ms: 10_000, max: 200 },
    { ms: 60_000, max: 800 },
  ],
};

export interface PortraitQueue<T> {
  /**
   * Loads `url` once, when the limits allow, before waiting requests of
   * lower `priority`. Every request for one URL gets the same result.
   */
  request(url: string, priority: number): Promise<T>;
}

interface Waiting<T> {
  url: string;
  priority: number;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

/** Runs `load` for each requested URL within `limits`. */
export function createPortraitQueue<T>(
  load: (url: string) => Promise<T>,
  limits: PortraitQueueLimits,
): PortraitQueue<T> {
  const results = new Map<string, Promise<T>>();
  // Highest priority first; equal priorities in the order they were asked.
  const waiting: Waiting<T>[] = [];
  const starts: number[] = [];
  const longest = Math.max(0, ...limits.windows.map((w) => w.ms));
  let running = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  /** Milliseconds until every window allows another start; 0 when they do now. */
  function wait(now: number): number {
    while (starts.length > 0 && starts[0]! <= now - longest) starts.shift();
    let delay = 0;
    for (const { ms, max } of limits.windows) {
      const inWindow = starts.filter((t) => t > now - ms);
      if (inWindow.length >= max) {
        // The window allows a start once its oldest counted start leaves it.
        delay = Math.max(delay, inWindow[inWindow.length - max]! + ms - now);
      }
    }
    return delay;
  }

  function pump() {
    while (running < limits.concurrency && waiting.length > 0) {
      const now = Date.now();
      const delay = wait(now);
      if (delay > 0) {
        if (timer === null) {
          timer = setTimeout(() => {
            timer = null;
            pump();
          }, delay);
        }
        return;
      }
      const next = waiting.shift()!;
      starts.push(now);
      running++;
      load(next.url)
        .then(next.resolve, next.reject)
        .finally(() => {
          running--;
          pump();
        });
    }
  }

  return {
    request(url, priority) {
      const known = results.get(url);
      if (known) return known;
      const result = new Promise<T>((resolve, reject) => {
        const entry = { url, priority, resolve, reject };
        const at = waiting.findIndex((w) => w.priority < priority);
        if (at === -1) waiting.push(entry);
        else waiting.splice(at, 0, entry);
      });
      results.set(url, result);
      pump();
      return result;
    },
  };
}
