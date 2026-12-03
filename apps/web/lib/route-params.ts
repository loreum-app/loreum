/*
 * Slugs can contain letters of any script ("фортуна", "일련번호"). Next.js
 * hands route params and the pathname to the app percent-encoded
 * ("%D1%84..."), while the API returns slugs as plain text. These helpers
 * decode route values once, where they enter the app, so the app compares
 * and builds URLs from plain slugs. fetch and the browser percent-encode the
 * non-ASCII characters of a URL built from a plain slug, and slugs contain no
 * characters that have a meaning in a URL, such as "/", "?", "#", or "%".
 */

// Characters that change a URL's meaning. No slug contains them.
const URL_SYNTAX = /[/?#%\\]/;

/**
 * Decodes one route value, which Next.js passes percent-encoded to pages and
 * decoded to generateMetadata. A value that decodes to characters no slug
 * contains, such as "/", is returned percent-encoded instead, so code can put
 * the result in a URL path without it reaching a different route; such a
 * value matches no slug and leads to a not-found page. A value that is not
 * valid percent-encoding is returned unchanged.
 */
export function decodeRouteParam(value: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return value;
  }
  return URL_SYNTAX.test(decoded) ? encodeURIComponent(decoded) : decoded;
}

/** Decodes every value of a route's params. */
export function decodeRouteParams<T extends Record<string, string>>(
  params: T,
): T {
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => [
      key,
      decodeRouteParam(value),
    ]),
  ) as T;
}

/** Decodes each segment of a pathname, as decodeRouteParam does. */
export function decodePathname(pathname: string): string {
  return pathname.split("/").map(decodeRouteParam).join("/");
}
