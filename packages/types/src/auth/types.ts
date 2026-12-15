export type Role = "USER" | "ADMIN";

export type OAuthProvider = "google" | "discord" | "linkedin";

/** A provider account the user can sign in with. */
export interface SignInMethod {
  id: string;
  provider: OAuthProvider;
  linkedAt: string;
}

export interface CurrentUser {
  id: string;
  email: string;
  name: string | null;
  username: string;
  avatarUrl: string | null;
  roles: Role[];
}

export interface Session {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  lastActiveAt: string;
  expiresAt: string;
  createdAt: string;
  /** True for the session making the request. */
  current: boolean;
}
