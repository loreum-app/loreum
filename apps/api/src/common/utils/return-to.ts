/** Longest return path accepted, so a cookie or URL carrying one stays small. */
const MAX_RETURN_TO_LENGTH = 2048;

/**
 * A post-login or post-checkout destination as a path on the web app, or
 * null when `value` is anything else.
 *
 * Browsers remove tabs and line breaks from a URL before reading it, so
 * "/\t/evil.example" passes a "starts with / but not //" check and then
 * opens //evil.example. Prefix checks are therefore not enough: any ASCII
 * control character or whitespace is refused, and the value is resolved
 * against the web app's origin the way a browser resolves it. Only a value
 * that stays on that origin is accepted, and the caller gets the resolved
 * path, query, and fragment, which is what it must redirect to.
 */
export function normalizeReturnTo(
  value: unknown,
  webUrl: string,
): string | null {
  if (
    typeof value !== "string" ||
    value.length > MAX_RETURN_TO_LENGTH ||
    !value.startsWith("/") ||
    // eslint-disable-next-line no-control-regex
    /[\x00-\x20\x7f]/.test(value)
  ) {
    return null;
  }
  const origin = new URL(webUrl).origin;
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
 * Where the OAuth callback sends a freshly signed-in user: back to the page
 * that started the sign-in when it is a path on the web app, otherwise to
 * their projects.
 */
export function postLoginRedirect(webUrl: string, returnTo: unknown): string {
  return `${webUrl}${normalizeReturnTo(returnTo, webUrl) ?? "/projects"}`;
}
