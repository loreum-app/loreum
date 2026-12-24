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
 * Waits until every picture in `root` has loaded or failed, since a page is
 * printed as it stands. Gives the number that failed.
 */
export async function picturesReady(root: HTMLElement): Promise<number> {
  const results = await Promise.all(
    [...root.querySelectorAll("img")].map(
      (image) =>
        new Promise<boolean>((resolve) => {
          const settle = () => resolve(image.naturalWidth > 0);
          if (image.complete) return settle();
          image.addEventListener("load", settle, { once: true });
          image.addEventListener("error", settle, { once: true });
        }),
    ),
  );
  return results.filter((loaded) => !loaded).length;
}
