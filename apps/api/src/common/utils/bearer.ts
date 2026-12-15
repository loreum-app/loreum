/**
 * Extract a bearer token from an Authorization header. RFC 9110 §11.1: the
 * auth scheme is case-insensitive, and some clients send `bearer …`.
 * Returns null when the header is absent or not a bearer credential.
 */
export function extractBearerToken(
  header: string | string[] | undefined,
): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return null;
  // Trimmed first: /(.+?)\s*$/ was quadratic in a run of inner whitespace,
  // and this runs on every unauthenticated request that sends the header.
  const credential = value.trim();
  const scheme = /^bearer\s+/i.exec(credential);
  return scheme && scheme[0].length < credential.length
    ? credential.slice(scheme[0].length)
    : null;
}
