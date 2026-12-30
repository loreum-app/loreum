/**
 * How many searches of a whole world the API takes in a time, with a little
 * time added for the way there (THROTTLE_TIERS.unlinkedNamesOfWorld). Its
 * limit for a minute isn't kept here: an error says more than a long wait.
 */
const LIMITS = [
  { searches: 2, ms: 1_100 },
  { searches: 8, ms: 10_100 },
];

let last: Promise<void> = Promise.resolve();
/** When the latest searches began, the newest last. */
let starts: number[] = [];

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function untilNextStart(): number {
  const now = Date.now();
  return Math.max(
    0,
    ...LIMITS.map(
      ({ searches, ms }) => (starts.at(-searches) ?? -Infinity) + ms - now,
    ),
  );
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
      const wait = untilNextStart();
      if (wait) await pause(wait);
      if (signal.aborted) return;
      starts = [...starts, Date.now()].slice(-8);
      await search().then(resolve, reject);
    });
  });
}
