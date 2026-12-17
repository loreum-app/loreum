/**
 * A page to return to after signing in or checking out, or null when
 * `value` is not a path on this site. Matches the API's isSafeReturnTo: one
 * leading "/", not "//host" or "/\host" (which browsers read as another
 * site), and no line breaks.
 */
export function safeReturnTo(value: string | null | undefined): string | null {
  return typeof value === "string" &&
    value.length > 1 &&
    value.length <= 2048 &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\") &&
    !/[\r\n]/.test(value)
    ? value
    : null;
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
