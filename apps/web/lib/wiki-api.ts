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

/** A wiki API answer as the cache stores it: the body, or null for 404. */
type WikiAnswer = { found: true; body: unknown } | { found: false };

/**
 * Server-side read of the public wiki API, made while rendering a visitor's
 * request. Returns null on 404 so pages can call notFound(); any other
 * failure throws, so the error boundary renders instead of an empty page
 * that looks like a world with no content.
 *
 * The answer is cached by path and shared by every visitor for
 * WIKI_REVALIDATE_SECONDS, or until the world changes. When it is missing or
 * stale, the API is asked on behalf of the visitor whose request needs it:
 * their address goes in X-Forwarded-For (see visitorAddress), so the read
 * counts against their own rate limit. The address is kept out of the cache
 * key, so it does not split the cache per visitor.
 */
export async function wikiGet<T>(path: string): Promise<T | null> {
  const worldSlug = worldSlugOf(path);
  const visitor = await visitorAddress();
  const read = unstable_cache(
    () => fetchWikiAnswer(path, visitor),
    ["wiki-api", path],
    {
      revalidate: WIKI_REVALIDATE_SECONDS,
      tags: worldSlug ? [worldCacheTag(worldSlug)] : [],
    },
  );
  const answer = await read();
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
