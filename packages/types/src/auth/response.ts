import { CurrentUser, OAuthProvider, Session } from "./types";

export interface CurrentUserResponse extends CurrentUser {}

export interface SessionsResponse {
  sessions: Session[];
}

export interface InvalidateSessionsResponse {
  invalidated: number;
}

/** Sign-in providers this server has configured, in display order. */
export interface AuthProvidersResponse {
  providers: OAuthProvider[];
}
