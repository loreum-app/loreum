import * as crypto from "crypto";
import { isOAuthProvider, OAuthProvider } from "./providers";

/**
 * A first sign-in waiting for its user to confirm a new account, because
 * other accounts give the same address. The callback cannot ask mid-flow,
 * so it puts this in a signed, HttpOnly cookie and sends the browser to the
 * confirmation page; no account exists until the user confirms.
 */
export interface PendingSignup {
  /** Random; a confirmed or cancelled signup's nonce is not accepted again. */
  nonce: string;
  provider: OAuthProvider;
  providerId: string;
  /** The address the provider gave. */
  email: string;
  /** The provider said it verified the address (see OAuthUserData). */
  emailVerified: boolean;
  name: string | null;
  avatarUrl: string | null;
  /** Same-site path to open after the account is created, if any. */
  returnTo: string | null;
  /** When the callback ran, in milliseconds since the epoch. */
  issuedAt: number;
}

export const PENDING_SIGNUP_COOKIE = "pending_signup";
export const PENDING_SIGNUP_TTL_MS = 10 * 60 * 1000;

export function encodePendingSignup(
  signup: PendingSignup,
  secret: string,
): string {
  const encoded = Buffer.from(JSON.stringify(signup)).toString("base64url");
  return `${encoded}.${sign(encoded, secret)}`;
}

/**
 * The pending signup in a cookie value, or null when the value is missing,
 * malformed, signed with another secret, or older than its lifetime. The
 * cookie's Max-Age is only a request to the browser, so the age is checked
 * here too.
 */
export function decodePendingSignup(
  value: unknown,
  secret: string,
  now = Date.now(),
): PendingSignup | null {
  if (typeof value !== "string") return null;
  const [encoded, signature, extra] = value.split(".");
  if (!encoded || !signature || extra !== undefined) return null;
  if (!safeEqual(signature, sign(encoded, secret))) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const signup = asPendingSignup(parsed);
  if (!signup) return null;
  const age = now - signup.issuedAt;
  return age >= 0 && age <= PENDING_SIGNUP_TTL_MS ? signup : null;
}

function asPendingSignup(value: unknown): PendingSignup | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (
    typeof v.nonce !== "string" ||
    typeof v.provider !== "string" ||
    !isOAuthProvider(v.provider) ||
    typeof v.providerId !== "string" ||
    typeof v.email !== "string" ||
    typeof v.emailVerified !== "boolean" ||
    !optionalString(v.name) ||
    !optionalString(v.avatarUrl) ||
    !optionalString(v.returnTo) ||
    typeof v.issuedAt !== "number"
  ) {
    return null;
  }
  return {
    nonce: v.nonce,
    provider: v.provider,
    providerId: v.providerId,
    email: v.email,
    emailVerified: v.emailVerified,
    name: v.name,
    avatarUrl: v.avatarUrl,
    returnTo: v.returnTo,
    issuedAt: v.issuedAt,
  };
}

function optionalString(field: unknown): field is string | null {
  return field === null || typeof field === "string";
}

function sign(value: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`pending-signup:${value}`)
    .digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
