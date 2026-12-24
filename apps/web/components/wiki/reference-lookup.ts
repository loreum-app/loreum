import { cache } from "react";
import type { ReferenceResolutions } from "@loreum/types";
import { MAX_API_PATH_LENGTH, wikiGet } from "@/lib/wiki-api";

/** The most targets the API resolves in one request. */
const MAX_TARGETS_PER_LOOKUP = 200;

/**
 * What a world's written [[...]] targets refer to. Each target is looked up
 * once, and texts that ask at about the same time share requests: a page can
 * hold hundreds of texts, and one request for each would pass the visitor's
 * rate limit.
 */
export class ReferenceLookup {
  private readonly asked = new Map<string, Promise<ReferenceResolutions>>();
  private waiting: string[] = [];
  private nextLookup: Promise<ReferenceResolutions> | null = null;

  constructor(private readonly worldSlug: string) {}

  /**
   * The answers for `targets`, by target. One too long to send on its own,
   * longer than any name, has no answer.
   */
  async resolve(targets: readonly string[]): Promise<ReferenceResolutions> {
    const answers = new Set<Promise<ReferenceResolutions>>();
    for (const target of targets) {
      let answer = this.asked.get(target);
      if (!answer) {
        this.waiting.push(target);
        answer = this.nextLookup ??= this.lookUpWaiting();
        this.asked.set(target, answer);
      }
      answers.add(answer);
    }
    return Object.assign({}, ...(await Promise.all(answers)));
  }

  private async lookUpWaiting(): Promise<ReferenceResolutions> {
    // The page's other texts ask before the timer runs.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const targets = this.waiting;
    this.waiting = [];
    this.nextLookup = null;
    const answers = await Promise.all(
      lookupPaths(this.worldSlug, targets).map((path) =>
        wikiGet<ReferenceResolutions>(path),
      ),
    );
    return Object.assign({}, ...answers.map((answer) => answer ?? {}));
  }
}

/**
 * As many addresses as needed to keep each within the API's limits on
 * targets and path length. They are in order of name, so a page's addresses,
 * which its answers are cached by, don't depend on the order it renders in.
 */
function lookupPaths(worldSlug: string, targets: readonly string[]): string[] {
  const prefix = `/worlds/${worldSlug}/references/resolve?`;
  const batches: string[][] = [];
  let batch: string[] = [];
  let length = prefix.length;
  for (const target of [...targets].sort()) {
    const param = `target=${encodeURIComponent(target)}`;
    if (prefix.length + param.length > MAX_API_PATH_LENGTH) continue;
    if (
      batch.length === MAX_TARGETS_PER_LOOKUP ||
      (batch.length > 0 && length + 1 + param.length > MAX_API_PATH_LENGTH)
    ) {
      batches.push(batch);
      batch = [];
      length = prefix.length;
    }
    length += (batch.length > 0 ? 1 : 0) + param.length;
    batch.push(param);
  }
  if (batch.length > 0) batches.push(batch);
  return batches.map((params) => `${prefix}${params.join("&")}`);
}

/** The lookup every text of the page being rendered shares. */
export const pageReferenceLookup = cache(
  (worldSlug: string) => new ReferenceLookup(worldSlug),
);
