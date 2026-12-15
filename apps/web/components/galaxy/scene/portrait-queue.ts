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

/** Loaded portraits kept for reuse: more than one large world's map shows. */
export const KEPT_PORTRAITS = 1000;

export interface PortraitQueue<T> {
  /**
   * Loads `url` once, when the limits allow, before waiting requests of
   * lower `priority`, and resolves to the result, or null when the load
   * failed or every owner that asked for it cancelled first. Requests for
   * one URL share a load. A successful result is kept for later requests
   * (the latest KEPT_PORTRAITS); a failed one is not, so asking again
   * retries.
   */
  request(url: string, priority: number, owner: object): Promise<T | null>;
  /**
   * Drops the loads `owner` asked for that have not started, unless another
   * owner still wants them. Loads already running finish.
   */
  cancel(owner: object): void;
}

interface Pending<T> {
  url: string;
  priority: number;
  owners: Set<object>;
  promise: Promise<T | null>;
  resolve: (value: T | null) => void;
}

/** Runs `load` for each requested URL within `limits`. */
export function createPortraitQueue<T>(
  load: (url: string) => Promise<T | null>,
  limits: PortraitQueueLimits,
  kept = KEPT_PORTRAITS,
): PortraitQueue<T> {
  // Successful results, oldest use first.
  const loaded = new Map<string, T>();
  const pending = new Map<string, Pending<T>>();
  // Highest priority first; equal priorities in the order they were asked.
  const waiting: Pending<T>[] = [];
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

  function keep(url: string, value: T) {
    loaded.delete(url);
    loaded.set(url, value);
    if (loaded.size > kept) loaded.delete(loaded.keys().next().value!);
  }

  function enqueue(entry: Pending<T>) {
    const at = waiting.findIndex((w) => w.priority < entry.priority);
    if (at === -1) waiting.push(entry);
    else waiting.splice(at, 0, entry);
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
        .catch(() => null)
        .then((value) => {
          pending.delete(next.url);
          if (value !== null) keep(next.url, value);
          next.resolve(value);
        })
        .finally(() => {
          running--;
          pump();
        });
    }
  }

  return {
    request(url, priority, owner) {
      const done = loaded.get(url);
      if (done !== undefined) {
        keep(url, done);
        return Promise.resolve(done);
      }
      const known = pending.get(url);
      if (known) {
        known.owners.add(owner);
        const at = waiting.indexOf(known);
        if (at !== -1 && priority > known.priority) {
          waiting.splice(at, 1);
          known.priority = priority;
          enqueue(known);
        }
        return known.promise;
      }
      let resolve!: (value: T | null) => void;
      const promise = new Promise<T | null>((r) => (resolve = r));
      const entry = {
        url,
        priority,
        owners: new Set([owner]),
        promise,
        resolve,
      };
      pending.set(url, entry);
      enqueue(entry);
      pump();
      return promise;
    },

    cancel(owner) {
      for (let i = waiting.length - 1; i >= 0; i--) {
        const entry = waiting[i]!;
        if (!entry.owners.delete(owner) || entry.owners.size > 0) continue;
        waiting.splice(i, 1);
        pending.delete(entry.url);
        entry.resolve(null);
      }
      if (waiting.length === 0 && timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
