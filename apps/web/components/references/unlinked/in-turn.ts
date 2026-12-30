import { ApiError } from "@/lib/api";

/**
 * How many searches of a whole world the API takes in a time, with a little
 * time added for the way there (THROTTLE_TIERS.unlinkedNamesOfWorld). Its
 * limit for a minute isn't kept here: the API says how long to wait then.
 */
const LIMITS = [
  { searches: 2, ms: 1_100 },
  { searches: 8, ms: 10_100 },
];

/** How often a request is sent before the author hears that it was refused. */
const TRIES = 3;

let last: Promise<void> = Promise.resolve();
/** When the latest searches began, the newest last. */
let starts: number[] = [];

/** Ends early when nobody waits any more, so the next in turn can go on. */
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done);
  });

function untilNextStart(): number {
  const now = Date.now();
  return Math.max(
    0,
    ...LIMITS.map(
      ({ searches, ms }) => (starts.at(-searches) ?? -Infinity) + ms - now,
    ),
  );
}

const hasBegun = () => {
  starts = [...starts, Date.now()].slice(-8);
};

/**
 * Sends a request again, after the time the API gives, when the API refuses it
 * for coming too quickly. Such a request did nothing, so this is safe for a
 * change as well.
 */
export async function patiently<T>(
  send: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await send();
    } catch (err) {
      const seconds =
        err instanceof ApiError && err.status === 429
          ? err.retryAfterSeconds
          : null;
      if (seconds === null || tries === TRIES) throw err;
      await pause(seconds * 1000, signal);
      if (signal?.aborted) throw err;
    }
  }
}

/** Counts each time the search is sent among those that the API limits. */
const counting =
  <T>(search: () => Promise<T>) =>
  () => {
    hasBegun();
    return search();
  };

/**
 * Runs a search of a few records' texts at once. It has a higher limit of its
 * own, but the API counts it when it limits those of a whole world.
 */
export function atOnce<T>(
  search: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  return patiently(counting(search), signal);
}

/**
 * Runs searches of a whole world one after another, no faster than the API
 * takes them, however many lists ask for one at once. A search that isn't
 * wanted any more when its turn comes is left out, and never settles.
 */
export function inTurn<T>(
  signal: AbortSignal,
  search: () => Promise<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    last = last.then(async () => {
      if (signal.aborted) return;
      // Others can begin at once in the meantime, which makes the wait longer.
      for (let wait = untilNextStart(); wait > 0; wait = untilNextStart()) {
        await pause(wait, signal);
        if (signal.aborted) return;
      }
      await patiently(counting(search), signal).then(resolve, reject);
    });
  });
}
