import { Role, ApiKeyPermission } from "../../../generated/prisma/client";
import type { OAuthProvider } from "../oauth/providers";

/** The one algorithm session tokens are signed and accepted with. */
export const SESSION_ALGORITHM = "HS256";

export interface JwtPayload {
  sub: string; // userId
  email: string;
  roles: Role[];
  sessionId: string;
  tokenFamily: string;
  iat?: number;
  exp?: number;
}

export interface AuthUser {
  id: string;
  email: string;
  /**
   * Whether the account proved its address. False only for a signed-in
   * session; EmailVerifiedInterceptor then refuses every route not marked
   * @AllowUnverifiedEmail().
   */
  emailVerified: boolean;
  roles: Role[];
  sessionId: string;
  /** Present when authenticated via API key instead of JWT session */
  apiKey?: {
    id: string;
    projectId: string;
    projectSlug: string;
    permissions: ApiKeyPermission;
  };
}

/** A provider account as the provider describes it after a sign-in. */
export interface OAuthUserData {
  provider: OAuthProvider;
  providerId: string;
  /** Null when the provider account has no email address. */
  email: string | null;
  /**
   * True only when the provider states it has verified the email. Only
   * Google's statement is trusted (trustsEmailVerification).
   */
  emailVerified: boolean;
  name?: string;
  avatarUrl?: string;
}

export type OAuthLoginResult =
  | { kind: "signed-in"; user: AuthUser; token: string }
  | ({ kind: "refused" } & OAuthSignInRefusal);

/**
 * Why a sign-in was refused, with what the sign-in page needs to explain it.
 * Every account needs an address, and a new account's address comes from
 * the provider. `account_exists`: a verified account already has the
 * address; `existingProviders` names how it signs in, or is empty when the
 * provider did not verify the address (see AuthService.handleOAuthLogin).
 */
export type OAuthSignInRefusal =
  | { reason: "email_missing" }
  | { reason: "account_exists"; existingProviders: OAuthProvider[] };
