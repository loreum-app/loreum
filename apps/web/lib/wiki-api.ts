import { isIP } from "node:net";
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
 * How long a rendered wiki page may be served before it is rebuilt. The API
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

/**
 * Server-side fetch for public wiki data that every visitor sees alike. Next
 * caches it and shares it between visitors, and static pages render it with
 * no visitor at all, so the web server reads it as itself, naming no
 * visitor, with API_INTERNAL_SECRET; the API does not rate-limit those reads.
 * Returns null on 404 so pages can call notFound(); any other failure throws,
 * so the error boundary renders instead of an empty page that looks like a
 * world with no content.
 */
export async function wikiGet<T>(path: string): Promise<T | null> {
  const worldSlug = worldSlugOf(path);
  const secret = process.env.API_INTERNAL_SECRET;
  const response = await fetch(`${serverApiUrl()}${path}`, {
    headers: secret ? { "Loreum-Internal-Secret": secret } : {},
    next: {
      revalidate: WIKI_REVALIDATE_SECONDS,
      tags: worldSlug ? [worldCacheTag(worldSlug)] : [],
    },
  });
  return wikiResult<T>(response, path);
}

/**
 * Server-side fetch whose path the visitor chooses, such as a filter in the
 * query string, made during that visitor's request. It counts against the
 * visitor's own rate limit, so nobody can make the web server send the API
 * an endless series of different requests. It is not cached: a cached copy
 * would be keyed by the visitor's address and never shared. Only callable
 * while rendering a request (it reads the request's headers).
 */
export async function wikiGetForVisitor<T>(path: string): Promise<T | null> {
  const visitor = await visitorAddress();
  const response = await fetch(`${serverApiUrl()}${path}`, {
    headers: visitor ? { "X-Forwarded-For": visitor } : {},
    cache: "no-store",
  });
  return wikiResult<T>(response, path);
}

/**
 * The visitor's address as Cloudflare names it in CF-Connecting-IP, which
 * Cloudflare sets on every request it passes on, replacing any value the
 * client sent. Null when the header is missing or not one address. Other
 * forwarding headers are client-controlled (Next keeps a client's own
 * X-Forwarded-For), so they are never read. Without an address the request
 * names no visitor and, sent without the internal secret, the API counts it
 * against the web server's own address like any other client.
 */
async function visitorAddress(): Promise<string | null> {
  const value = (await headers()).get("cf-connecting-ip")?.trim();
  return value && isIP(value) ? value : null;
}

async function wikiResult<T>(
  response: Response,
  path: string,
): Promise<T | null> {
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Public wiki API returned ${response.status} for ${path}`);
  }
  return (await response.json()) as T;
}
