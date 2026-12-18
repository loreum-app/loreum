import type { McpAuthContext } from "../oauth/oauth.types";

/**
 * Who made a change. A credential's `userId` is the person who created it,
 * recorded as the history entry's actorUserId.
 */
export type AuditContext =
  | { type: "user"; id: string; label?: string }
  | { type: "api_key"; id: string; label?: string; userId?: string }
  | { type: "oauth_connection"; id: string; label?: string; userId?: string };

/** The person behind a change, or null when a credential's user is unknown. */
export function actorUserId(actor: AuditContext): string | null {
  return actor.type === "user" ? actor.id : (actor.userId ?? null);
}

export function auditContextFromUser(user: {
  id: string;
  username?: string;
}): AuditContext {
  return { type: "user", id: user.id, label: user.username };
}

export function auditContextFromMcp(ctx: McpAuthContext): AuditContext {
  return {
    type: ctx.kind === "api_key" ? "api_key" : "oauth_connection",
    id: ctx.credentialId,
    label: ctx.clientName ?? undefined,
    userId: ctx.userId,
  };
}
