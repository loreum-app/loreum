/** Longest return path accepted, so a cookie or URL carrying one stays small. */
const MAX_RETURN_TO_LENGTH = 2048;

/**
 * A post-login or post-checkout destination as a path on the web app, or
 * null when `value` is anything else.
 *
 * Browsers remove tabs and line breaks from a URL before reading it, so
 * "/\t/evil.example" passes a "starts with / but not //" check and then
 * opens //evil.example. Prefix checks are therefore not enough: any ASCII
 * control character, whitespace, or backslash (which URL parsers read as
 * "/") is refused, and the value is resolved against the web app's origin
 * the way a browser resolves it. Only a value that stays on that origin and
 * whose resolved path does not start with "//" is accepted. The caller gets
 * the resolved path, query, and fragment, and redirects to the web app's
 * URL followed by that path.
 */
export function normalizeReturnTo(
  value: unknown,
  webUrl: string,
): string | null {
  if (
    typeof value !== "string" ||
    value.length > MAX_RETURN_TO_LENGTH ||
    !value.startsWith("/") ||
    value.includes("\\") ||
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
  // Dot segments can leave a resolved path starting with "//": "/..//x"
  // resolves to "//x" on this origin, and "//x" as a relative URL opens x.
  if (resolved.origin !== origin || resolved.pathname.startsWith("//")) {
    return null;
  }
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
