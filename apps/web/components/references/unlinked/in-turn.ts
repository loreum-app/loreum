/**
 * The time between the starts of two searches of a whole world. The API takes
 * two a second, and answers one of a person's at a time.
 */
const BETWEEN_SEARCHES_MS = 600;

let last: Promise<void> = Promise.resolve();

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs searches of a whole world one after another, however many lists ask
 * for one at once. A search that isn't wanted any more when its turn comes is
 * left out, and never settles.
 */
export function inTurn<T>(
  signal: AbortSignal,
  search: () => Promise<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    last = last.then(async () => {
      if (signal.aborted) return;
      const next = pause(BETWEEN_SEARCHES_MS);
      await search().then(resolve, reject);
      await next;
    });
  });
}
