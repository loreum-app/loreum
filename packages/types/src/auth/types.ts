export type Role = "USER" | "ADMIN";

export type OAuthProvider = "google" | "discord" | "linkedin";

export interface CurrentUser {
  id: string;
  email: string;
  /**
   * The account proved its address. Until it has, the API refuses it every
   * route but these: reading itself, the email verification routes, and
   * signing out.
   */
  emailVerified: boolean;
  /** The provider the account signs in with; each account has one. */
  signInProvider: OAuthProvider | null;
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

/** An account's address and where its emailed code stands. */
export interface EmailVerificationStatus {
  email: string;
  verified: boolean;
  /** When the code for the current address was sent; null if none was. */
  codeSentAt: string | null;
}
