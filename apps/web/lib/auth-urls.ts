import type { OAuthProvider } from "@loreum/types";
import { API_URL } from "./api";
import { safeReturnTo } from "./return-to";

/**
 * Starts a sign-in with `provider`. Only same-site relative paths are
 * forwarded to the API as post-login destinations.
 */
export function signInUrl(
  provider: OAuthProvider,
  returnTo: string | null,
): string {
  const safe = safeReturnTo(returnTo);
  return `${API_URL}/auth/${provider}${safe ? `?return_to=${encodeURIComponent(safe)}` : ""}`;
}
