import type { WorldBibleAudience, WorldBiblePictures } from "@loreum/types";

/** What someone chose for a world bible. */
export interface BibleChoices {
  /** Null for a player, whose copy holds what they can read. */
  audience: WorldBibleAudience | null;
  pictures: WorldBiblePictures;
  /** Contents and details left out; see WorldBibleRequest.without. */
  without: string[];
}

/** The address of one part of the bible these choices make. */
export function biblePath(
  projectSlug: string,
  { audience, pictures, without }: BibleChoices,
  part: number,
): string {
  const query = new URLSearchParams({ pictures, part: String(part) });
  if (audience) query.set("audience", audience);
  if (without.length) query.set("without", without.join(","));
  return `/projects/${encodeURIComponent(projectSlug)}/world-bible?${query}`;
}

/** Whether two sets of choices make the same bible. */
export function sameChoices(a: BibleChoices, b: BibleChoices): boolean {
  return (
    a.audience === b.audience &&
    a.pictures === b.pictures &&
    [...a.without].sort().join() === [...b.without].sort().join()
  );
}

/** A record's place in the printed page, for links to it. */
export function bibleAnchor(id: string): string {
  return `bible-${id}`;
}

/**
 * Pictures asked for at once, and how often. The API gives one address 1,200
 * a minute, so this stays within it for a part of any size.
 */
const BATCH = 20;
const BATCH_EVERY_MS = 1000;
/** Waits before the pictures that failed are asked for again. */
const RETRY_AFTER_MS = [2_000, 5_000, 15_000];
/** A picture that takes longer than this counts as failed. */
const PICTURE_TIMEOUT_MS = 30_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const isLoaded = (image: HTMLImageElement) =>
  image.complete && image.naturalWidth > 0;

/** Loads one picture now, or again if it failed before. */
function loadPicture(image: HTMLImageElement): Promise<void> {
  return new Promise((resolve) => {
    if (isLoaded(image)) return resolve();
    const settle = () => {
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(settle, PICTURE_TIMEOUT_MS);
    image.addEventListener("load", settle, { once: true });
    image.addEventListener("error", settle, { once: true });
    const failedBefore = image.complete;
    image.loading = "eager";
    // Setting the same address starts the request again.
    if (failedBefore) image.setAttribute("src", image.src);
  });
}

/**
 * Loads every picture in `root`, since a page is printed as it stands and the
 * preview only loads those scrolled to. Gives the number that couldn't be
 * loaded, after trying them again. Stops early when `signal` is aborted.
 */
export async function loadPictures(
  root: HTMLElement,
  {
    onProgress,
    signal,
  }: {
    onProgress: (loaded: number, total: number) => void;
    signal: AbortSignal;
  },
): Promise<number> {
  const all = [...root.querySelectorAll("img")];
  const missing = () => all.filter((image) => !isLoaded(image));
  for (const wait of [0, ...RETRY_AFTER_MS]) {
    const wanted = missing();
    if (!wanted.length || signal.aborted) break;
    await pause(wait);
    for (let at = 0; at < wanted.length && !signal.aborted; at += BATCH) {
      onProgress(all.length - missing().length, all.length);
      await Promise.all([
        ...wanted.slice(at, at + BATCH).map(loadPicture),
        at + BATCH < wanted.length ? pause(BATCH_EVERY_MS) : null,
      ]);
    }
  }
  return missing().length;
}
