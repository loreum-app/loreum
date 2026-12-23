import { createHmac } from "crypto";

/** Prefix of invite tokens, so one pasted elsewhere is recognizable. */
const INVITE_TOKEN_PREFIX = "lrmi_";

/**
 * The secret part of an invite's link, worked out from the invite's id and
 * the server's secret. The database stores only its hash, so a copy of the
 * database opens no invite, and the API can still show the same link again.
 */
export function inviteToken(secret: string, inviteId: string): string {
  return (
    INVITE_TOKEN_PREFIX +
    createHmac("sha256", secret)
      .update(`invite-link:${inviteId}`)
      .digest("base64url")
  );
}
