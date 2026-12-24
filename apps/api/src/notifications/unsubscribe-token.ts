import { createHmac, timingSafeEqual } from "node:crypto";

/** Prefix of unsubscribe tokens, so one pasted elsewhere is recognizable. */
const PREFIX = "lrmu_";

function signature(secret: string, userId: string, projectId: string): string {
  return createHmac("sha256", secret)
    .update(`unsubscribe:${userId}:${projectId}`)
    .digest("base64url");
}

/**
 * The secret part of an email's unsubscribe link: whose emails about which
 * world, signed. It opens nothing and does one thing, turning those emails
 * off, so it doesn't expire: a link in an old email still works.
 */
export function unsubscribeToken(
  secret: string,
  userId: string,
  projectId: string,
): string {
  return `${PREFIX}${userId}.${projectId}.${signature(secret, userId, projectId)}`;
}

/** Who and which world a token names, or null unless this server signed it. */
export function readUnsubscribeToken(
  secret: string,
  token: string,
): { userId: string; projectId: string } | null {
  if (!token.startsWith(PREFIX)) return null;
  const [userId, projectId, signed, ...rest] = token
    .slice(PREFIX.length)
    .split(".");
  if (!userId || !projectId || !signed || rest.length > 0) return null;
  const given = Buffer.from(signed);
  const expected = Buffer.from(signature(secret, userId, projectId));
  return given.length === expected.length && timingSafeEqual(given, expected)
    ? { userId, projectId }
    : null;
}
