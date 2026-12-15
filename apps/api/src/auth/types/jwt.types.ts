import { Role, ApiKeyPermission } from "../../../generated/prisma/client";
import type { OAuthProvider } from "../oauth/providers";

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
  /** True only when the provider states it has verified the email. */
  emailVerified: boolean;
  name?: string;
  avatarUrl?: string;
}

export type OAuthLoginResult =
  | { kind: "signed-in"; user: AuthUser; token: string }
  | { kind: "refused"; reason: OAuthSignInRefusal };

/**
 * Why a provider sign-in that matches no linked account was refused. An
 * email is trusted to identify a person only when the provider has verified
 * it, so an unverified one neither joins an existing account nor claims the
 * address for a new one.
 */
export type OAuthSignInRefusal =
  | "email_missing"
  | "email_unverified"
  /** The user removed this provider account; only linking brings it back. */
  | "method_removed"
  /** The matching account already has a different account at this provider. */
  | "provider_already_linked";

export type OAuthLinkResult =
  | { kind: "linked" }
  /** The provider account already belongs to another Loreum account. */
  | { kind: "refused"; reason: "identity_taken" | "provider_already_linked" };
