import { ApiKeyPermission } from "../../generated/prisma/client";
import type { WorldRole } from "../world-access/world-viewer";

/** OAuth scopes understood by the MCP resource. */
export const MCP_SCOPES = ["read", "write"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export function scopesForPermission(p: ApiKeyPermission): McpScope[] {
  return p === "READ_WRITE" ? ["read", "write"] : ["read"];
}

export function permissionForScopes(
  scopes: readonly string[],
): ApiKeyPermission {
  return scopes.includes("write") ? "READ_WRITE" : "READ_ONLY";
}

/**
 * What the MCP guard resolves a bearer credential to. Every tool handler is
 * scoped to `projectId`; the project is never taken from request input.
 */
export interface McpAuthContext {
  kind: "api_key" | "oauth";
  /** ApiKey.id or McpConnection.id */
  credentialId: string;
  /** Public OAuth client_id, or "api-key" for keys. */
  clientId: string;
  clientName: string | null;
  projectId: string;
  projectSlug: string;
  /** The user the credential acts as: whoever created the key or connection. */
  userId: string;
  /** That user's role in the world, decided when the request arrived. */
  role: WorldRole;
  /**
   * Whether that role may open the storyboard now: always, except for a
   * player whose world doesn't let its players.
   */
  readsStoryboard: boolean;
  /**
   * The owner proved their address. McpAuthGuard refuses the credential
   * when they have not.
   */
  ownerEmailVerified: boolean;
  /** Drives citation URLs: public/unlisted worlds link to the wiki. */
  projectVisibility: "PRIVATE" | "PUBLIC" | "UNLISTED";
  permissions: ApiKeyPermission;
  scopes: McpScope[];
  /** RFC 8707 audience the credential was issued for (OAuth only). */
  resource: string | null;
  /** Access token expiry, seconds since epoch (OAuth only). */
  expiresAt?: number;
}

/**
 * A credential as stored, before WorldAccessService decides its user's role
 * in the world. McpCredentials turns it into an McpAuthContext.
 */
export type McpCredential = Omit<McpAuthContext, "role" | "readsStoryboard"> & {
  projectOwnerId: string;
};

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token?: string;
  scope: string;
}

/** Raw query/body of an authorization request before validation. */
export interface AuthorizeRequestInput {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  scope?: string;
  state?: string;
  resource?: string;
}
