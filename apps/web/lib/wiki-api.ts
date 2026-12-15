import { isIP } from "node:net";
import { unstable_cache } from "next/cache";
import { headers } from "next/headers";
import { API_URL } from "./api";

// Page paths are in their own module so client components can use them
// without importing this server-only fetching code.
export {
  chapterPath,
  plotPointPath,
  plotlinePath,
  scenePath,
  workPath,
  worldPath,
} from "./wiki-paths";

/**
 * How long cached wiki API data is served before it is read again. The API
 * also asks the web app to drop a world's cached data when the world changes
 * (see app/api/wiki-revalidate), so this is the delay only when that request
 * fails or isn't configured.
 */
export const WIKI_REVALIDATE_SECONDS = 60;

/** The cache tag on every public wiki request for one world. */
export function worldCacheTag(worldSlug: string) {
  return `world:${worldSlug}`;
}

/** The world slug of a wiki API path such as /worlds/<slug>/timeline. */
function worldSlugOf(path: string): string | null {
  const match = /^\/worlds\/([^/?#]+)/.exec(path);
  return match?.[1] ?? null;
}

/**
 * Where server-side code reaches the API: API_INTERNAL_URL, the API's own
 * address on this machine, so the request does not leave through the public
 * hostname and come back through Cloudflare as the server's public IP. Read
 * at request time; falls back to the public address when unset.
 */
function serverApiUrl(): string {
  return process.env.API_INTERNAL_URL || API_URL;
}

/** Longer than any slug or handle the API gives out. */
const MAX_SEGMENT_LENGTH = 200;
/** Room for a long article's reference lookup. */
const MAX_PATH_LENGTH = 8192;

/**
 * An answer older than this is read again even when the cache still holds
 * it: Next serves a stale answer while refreshing it in the background, and
 * keeps serving it when that refresh fails, such as for a record deleted
 * while the revalidation request from the API was lost.
 */
const MAX_ANSWER_AGE_MS = 2 * WIKI_REVALIDATE_SECONDS * 1000;

/**
 * Collections of one world. Their paths name nothing but the world, and the
 * API answers only for a world that exists, so they add at most one cache
 * entry each per world.
 */
const WORLD_COLLECTIONS = new Set([
  "entities",
  "lore",
  "lore-categories",
  "storyboard",
  "timeline",
  "eras",
  "galaxy",
  "relationships",
  "search-index",
]);

/** Records of one world, addressed by slug. */
const WORLD_RECORDS = new Set(["entities", "lore", "plotlines", "works"]);

/**
 * How a path may be cached. "record": cache the answer only when it names
 * `key` in `field`, so a former slug, another name, or another spelling of
 * the address is read but never stored. "collection": cache an answer.
 * "none": never cache, because the visitor chooses the address, such as the
 * entity list's filters.
 *
 * Reference lookups are cached: their targets are written in the world's
 * records, which only cached, existing pages render, so a visitor cannot
 * choose them.
 */
type CachePolicy =
  | { kind: "record"; field: "slug" | "handle"; key: string }
  | { kind: "collection" }
  | { kind: "none" };

function cachePolicy(path: string): CachePolicy {
  const [pathname = "", query] = path.split("?", 2);
  const segments = pathname.split("/").slice(1);
  const decoded = (segment: string) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return null;
    }
  };
  if (segments[0] === "creators" && segments.length === 2) {
    const handle = decoded(segments[1]!);
    if (handle !== null && query === undefined) {
      return { kind: "record", field: "handle", key: handle };
    }
  }
  if (segments[0] !== "worlds") return { kind: "none" };
  const [, world, collection, record] = segments;
  if (segments.length === 2 && query === undefined) {
    const slug = decoded(world!);
    if (slug !== null) return { kind: "record", field: "slug", key: slug };
  }
  if (
    segments.length === 3 &&
    query === undefined &&
    WORLD_COLLECTIONS.has(collection!)
  ) {
    return { kind: "collection" };
  }
  if (
    segments.length === 4 &&
    query === undefined &&
    WORLD_RECORDS.has(collection!)
  ) {
    const slug = decoded(record!);
    if (slug !== null) return { kind: "record", field: "slug", key: slug };
  }
  if (
    segments.length === 4 &&
    collection === "references" &&
    record === "resolve" &&
    query !== undefined
  ) {
    return { kind: "collection" };
  }
  return { kind: "none" };
}

function withinLimits(path: string): boolean {
  if (path.length > MAX_PATH_LENGTH) return false;
  const pathname = path.split("?", 1)[0]!;
  return pathname
    .split("/")
    .every((segment) => segment.length <= MAX_SEGMENT_LENGTH);
}

/** A wiki API answer: the body, or not found. */
type WikiAnswer = { found: true; body: unknown } | { found: false };

/** A cached answer and when it was read, in epoch milliseconds. */
interface StoredAnswer {
  body: unknown;
  readAt: number;
}

/**
 * Thrown inside the cached read to return an answer without storing it:
 * Next's data cache stores what the read returns and nothing when it throws.
 */
class UncachedAnswer extends Error {
  constructor(readonly answer: WikiAnswer) {
    super("Wiki answer not cached");
  }
}

/**
 * Server-side read of the public wiki API, made while rendering a visitor's
 * request. Returns null on 404, and for an address longer than any real
 * one, so pages can call notFound(); any other failure throws, so the error
 * boundary renders instead of an empty page that looks like a world with no
 * content.
 *
 * Every read the API sees is made for the visitor whose request needs it:
 * their address goes in X-Forwarded-For (see visitorAddress), so it counts
 * against their own rate limit.
 *
 * Answers about content that exists are cached by path and shared by every
 * visitor for WIKI_REVALIDATE_SECONDS, or until the world changes (see
 * app/api/wiki-revalidate). The visitor's address is kept out of the cache
 * key. A not-found or failed answer, an answer reached through an address
 * other than the record's own, and any address a visitor composes (see
 * cachePolicy) are never stored, so the cache holds at most one entry per
 * page of real content.
 */
export async function wikiGet<T>(path: string): Promise<T | null> {
  if (!withinLimits(path)) return null;
  const visitor = await visitorAddress();
  const policy = cachePolicy(path);
  if (policy.kind === "none") {
    return bodyOf<T>(await fetchWikiAnswer(path, visitor));
  }

  const worldSlug = worldSlugOf(path);
  const read = unstable_cache(
    async (): Promise<StoredAnswer> => {
      const answer = await fetchWikiAnswer(path, visitor);
      if (!answer.found || !isCanonical(answer.body, policy)) {
        throw new UncachedAnswer(answer);
      }
      return { body: answer.body, readAt: Date.now() };
    },
    ["wiki-api", path],
    {
      revalidate: WIKI_REVALIDATE_SECONDS,
      tags: worldSlug ? [worldCacheTag(worldSlug)] : [],
    },
  );
  let stored: StoredAnswer;
  try {
    stored = await read();
  } catch (error) {
    if (error instanceof UncachedAnswer) return bodyOf<T>(error.answer);
    throw error;
  }
  if (Date.now() - stored.readAt > MAX_ANSWER_AGE_MS) {
    return bodyOf<T>(await fetchWikiAnswer(path, visitor));
  }
  return stored.body as T;
}

function isCanonical(body: unknown, policy: CachePolicy): boolean {
  if (policy.kind !== "record") return true;
  return (
    typeof body === "object" &&
    body !== null &&
    (body as Record<string, unknown>)[policy.field] === policy.key
  );
}

function bodyOf<T>(answer: WikiAnswer): T | null {
  return answer.found ? (answer.body as T) : null;
}

async function fetchWikiAnswer(
  path: string,
  visitor: string | null,
): Promise<WikiAnswer> {
  const response = await fetch(`${serverApiUrl()}${path}`, {
    headers: visitor ? { "X-Forwarded-For": visitor } : {},
    cache: "no-store",
  });
  if (response.status === 404) return { found: false };
  if (!response.ok) {
    throw new Error(`Public wiki API returned ${response.status} for ${path}`);
  }
  return { found: true, body: await response.json() };
}

/**
 * The visitor's address as Cloudflare names it in CF-Connecting-IP, which
 * Cloudflare sets on every request it passes on, replacing any value the
 * client sent. Null when the header is missing or not one address. Other
 * forwarding headers are client-controlled (Next keeps a client's own
 * X-Forwarded-For), so they are never read. Without an address the request
 * names no visitor, and the API counts it against the web server's loopback
 * address like any other client. Throws outside a request, so a read can
 * never be made without a visitor's request behind it.
 */
async function visitorAddress(): Promise<string | null> {
  const value = (await headers()).get("cf-connecting-ip")?.trim();
  return value && isIP(value) ? value : null;
}
