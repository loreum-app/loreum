import { isIP } from "node:net";
import { unstable_cache } from "next/cache";
import { headers } from "next/headers";
import type { WikiOverview } from "@loreum/types";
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
export function serverApiUrl(): string {
  return process.env.API_INTERNAL_URL || API_URL;
}

/**
 * The longest path sent to the API. Node, which runs the API, refuses a
 * request whose request line and headers pass 16 KB, so a longer path could
 * never be answered; this leaves room for the headers. No slug the API gives
 * out comes near it. Reference lookups are split to fit (see
 * components/wiki/rich-text.tsx).
 */
export const MAX_API_PATH_LENGTH = 12_000;

/**
 * An answer older than this is read again even when the cache still holds
 * it: Next serves a stale answer while refreshing it in the background, and
 * keeps serving it when that refresh fails, such as while the API is
 * unreachable.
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
  "family-tree",
  "relationships",
  "search-index",
  "maps",
]);

/** Records of one world, addressed by slug. */
const WORLD_RECORDS = new Set(["entities", "lore", "plotlines", "works"]);

/**
 * How a path may be cached.
 * - "record": cache the answer only when it names `key` in `field`, so a
 *   former slug, another name, or another spelling of the address is read
 *   but never stored.
 * - "collection": cache the answer.
 * - "entity-filter": the entity list filtered by type; cache it only when
 *   the query is the one the world's own type navigation uses.
 * - "none": never cache; the visitor composes the address.
 *
 * Reference lookups are cached: their targets are written in the world's
 * records, which only cached, existing pages render, so a visitor cannot
 * choose them.
 */
type CachePolicy =
  | { kind: "record"; field: "slug" | "handle" | "map.slug"; key: string }
  | { kind: "collection" }
  | { kind: "entity-filter"; world: string; query: string }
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
    segments.length === 3 &&
    query !== undefined &&
    collection === "entities"
  ) {
    return { kind: "entity-filter", world: world!, query };
  }
  if (
    segments.length === 4 &&
    query === undefined &&
    WORLD_RECORDS.has(collection!)
  ) {
    const slug = decoded(record!);
    if (slug !== null) return { kind: "record", field: "slug", key: slug };
  }
  // A map's view names its map's slug under `map`.
  if (segments.length === 4 && query === undefined && collection === "maps") {
    const slug = decoded(record!);
    if (slug !== null) return { kind: "record", field: "map.slug", key: slug };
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

/**
 * Whether an entity list query is one the world's type navigation links to,
 * written as the list page writes it: type, then itemType for a custom type.
 */
async function isKnownEntityFilter(
  world: string,
  query: string,
): Promise<boolean> {
  const overview = await wikiGet<WikiOverview>(`/worlds/${world}`);
  return (overview?.types ?? []).some((nav) => {
    const known = new URLSearchParams({ type: nav.type });
    if (nav.itemTypeSlug) known.set("itemType", nav.itemTypeSlug);
    return known.toString() === query;
  });
}

/** A wiki API answer: the body, or not found. */
type WikiAnswer = { found: true; body: unknown } | { found: false };

/**
 * What the cache stores for a path, with when it was read in epoch
 * milliseconds: the answer, or "gone" when a background refresh of stored
 * content found it missing.
 */
type StoredAnswer =
  | { kind: "answer"; body: unknown; readAt: number }
  | { kind: "gone"; readAt: number };

/**
 * Thrown from the cached read when a first read finds nothing to store:
 * Next stores what the read returns, and stores nothing when it throws.
 * wikiGet catches it, so nothing is logged.
 */
class UncachedAnswer extends Error {
  constructor(readonly answer: WikiAnswer) {
    super("Wiki answer not cached");
  }
}

/**
 * Server-side read of the public wiki API, made while rendering a visitor's
 * request. Returns null on 404, and for an address too long for the API, so
 * pages can call notFound(); any other failure throws, so the error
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
  const address = path.endsWith("?") ? path.slice(0, -1) : path;
  if (address.length > MAX_API_PATH_LENGTH) return null;
  const visitor = await visitorAddress();
  const policy = cachePolicy(address);
  if (
    policy.kind === "none" ||
    (policy.kind === "entity-filter" &&
      !(await isKnownEntityFilter(policy.world, policy.query)))
  ) {
    return bodyOf<T>(await fetchWikiAnswer(address, visitor));
  }

  // The cached read runs in the foreground when nothing is stored, before
  // `read()` settles, and in the background to refresh a stale entry, after
  // it settled. A first read that finds nothing to store throws, so nothing
  // is stored. A refresh stores whatever it finds, "gone" for not found, in
  // place of the entry it replaces, so the cache does not grow; throwing
  // there would make Next log an error and keep serving the old entry.
  let settled = false;
  const worldSlug = worldSlugOf(address);
  const read = unstable_cache(
    async (): Promise<StoredAnswer> => {
      const answer = await fetchWikiAnswer(address, visitor);
      if (answer.found && (settled || isCanonical(answer.body, policy))) {
        return { kind: "answer", body: answer.body, readAt: Date.now() };
      }
      if (settled) return { kind: "gone", readAt: Date.now() };
      throw new UncachedAnswer(answer);
    },
    ["wiki-api", address],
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
  } finally {
    settled = true;
  }
  if (Date.now() - stored.readAt > MAX_ANSWER_AGE_MS) {
    return bodyOf<T>(await fetchWikiAnswer(address, visitor));
  }
  return stored.kind === "answer" ? (stored.body as T) : null;
}

function isCanonical(body: unknown, policy: CachePolicy): boolean {
  if (policy.kind !== "record") return true;
  let value: unknown = body;
  for (const key of policy.field.split(".")) {
    value =
      typeof value === "object" && value !== null
        ? (value as Record<string, unknown>)[key]
        : undefined;
  }
  return value === policy.key;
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
