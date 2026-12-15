import type { OAuthProvider } from "@loreum/types";
import { API_URL } from "./api";

/**
 * Starts a sign-in with `provider`. Only same-site relative paths are
 * forwarded to the API as post-login destinations.
 */
export function signInUrl(
  provider: OAuthProvider,
  returnTo: string | null,
): string {
  const safe =
    returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//")
      ? returnTo
      : null;
  return `${API_URL}/auth/${provider}${safe ? `?return_to=${encodeURIComponent(safe)}` : ""}`;
}
