/**
 * A post-login destination is accepted only as a same-site path: it must start
 * with a single "/", must not be protocol-relative ("//host") or a backslash
 * variant browsers normalise to one ("/\host"), and must not contain line
 * breaks that could split the Location header.
 */
export function isSafeReturnTo(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 1 &&
    value.length <= 2048 &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\") &&
    !/[\r\n]/.test(value)
  );
}

/**
 * Where the OAuth callback sends a freshly signed-in user: back to the page
 * that started the sign-in when it is a safe same-site path, otherwise to
 * their projects.
 */
export function postLoginRedirect(webUrl: string, returnTo: unknown): string {
  return isSafeReturnTo(returnTo)
    ? `${webUrl}${returnTo}`
    : `${webUrl}/projects`;
}
