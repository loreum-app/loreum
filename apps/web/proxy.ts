import { NextResponse, type NextRequest } from "next/server";
import { API_ORIGIN } from "@/lib/api";
import { CHECKOUT_PATH } from "@/lib/checkout";
import {
  contentSecurityPolicy,
  NONCE_HEADER,
} from "@/lib/content-security-policy";

/**
 * Gives every page a Content-Security-Policy with a nonce of its own. Next
 * reads the nonce from the policy in the request's headers and puts it on the
 * scripts it writes; the root layout passes it to the app's inline scripts.
 * Pages are rendered for each request because of it (see app/layout.tsx).
 * The other security headers are the same for every answer, so next.config.js
 * sets them.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(
    crypto.getRandomValues(new Uint8Array(16)),
  ).toString("base64");
  const policy = contentSecurityPolicy({
    nonce,
    apiOrigin: API_ORIGIN,
    errorReportingDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    development: process.env.NODE_ENV === "development",
    payment: request.nextUrl.pathname === CHECKOUT_PATH,
  });

  const headers = new Headers(request.headers);
  headers.set(NONCE_HEADER, nonce);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  // Files and the API routes run no scripts.
  matcher: ["/((?!api/|_next/static/|_next/image).*)"],
};
