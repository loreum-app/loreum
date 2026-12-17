/** Longest return path accepted, as the API accepts. */
const MAX_RETURN_TO_LENGTH = 2048;

/**
 * A page to return to after signing in or checking out, as a path on this
 * site, or null when `value` is anything else. Callers navigate only to the
 * returned path. Matches the API's normalizeReturnTo.
 *
 * Browsers remove tabs and line breaks from a URL before reading it, so
 * "/\t/evil.example" passes a "starts with / but not //" check and then
 * opens //evil.example. Any ASCII control character or whitespace is
 * refused, and the value is resolved against the site's origin the way a
 * browser resolves it; only a value that stays on the origin is accepted.
 */
export function safeReturnTo(value: string | null | undefined): string | null {
  if (
    typeof value !== "string" ||
    value.length > MAX_RETURN_TO_LENGTH ||
    !value.startsWith("/") ||
    // eslint-disable-next-line no-control-regex
    /[\x00-\x20\x7f]/.test(value)
  ) {
    return null;
  }
  const origin = siteOrigin();
  let resolved: URL;
  try {
    resolved = new URL(value, origin);
  } catch {
    return null;
  }
  if (resolved.origin !== origin) return null;
  return `${resolved.pathname}${resolved.search}${resolved.hash}`;
}

/**
 * The site's origin. Pages render on the server too, where there is no
 * window; a placeholder origin answers the same question there, since a
 * value that stays on one origin when resolved stays on any.
 */
function siteOrigin(): string {
  return typeof window === "undefined"
    ? "https://loreum.invalid"
    : window.location.origin;
}

/** The sign-up page, returning to `returnTo` afterwards. */
export function signUpPath(returnTo: string): string {
  return `/auth/signup?return_to=${encodeURIComponent(returnTo)}`;
}

/** The new-world page, with `templateKey` chosen when given. */
export function newWorldPath(templateKey?: string | null): string {
  return templateKey
    ? `/projects/new?template=${encodeURIComponent(templateKey)}`
    : "/projects/new";
}
