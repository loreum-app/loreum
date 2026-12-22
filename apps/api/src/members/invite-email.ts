import type { MemberRole, WorldKind } from "../../generated/prisma/client";
import type { OutgoingMessage } from "../mail/outbound-mail";
import { roleLabel, withArticle } from "./member-labels";

/** Longest inviter name an invite email quotes. */
export const MAX_INVITER_NAME_LENGTH = 60;
/** Longest world name an invite email quotes. */
export const MAX_WORLD_NAME_LENGTH = 80;

export interface InviteEmail {
  /** Names this email in outbound_emails; one per invite link. */
  sendKey: string;
  /** The invited address, lowercased. */
  to: string;
  inviterName: string;
  worldName: string;
  worldKind: WorldKind;
  role: MemberRole;
  /** The invite link, with its token. */
  url: string;
  expiresAt: Date;
}

/**
 * The email that carries an invite link. Plain text. Only the inviter's
 * display name and the world's name come from users, each on one line and
 * cut to a length, so the email can't carry a message of the inviter's own.
 * The subject is recorded in outbound_emails, so it holds neither the
 * address nor the link.
 */
export function inviteEmail(invite: InviteEmail): OutgoingMessage {
  const inviter = oneLine(invite.inviterName, MAX_INVITER_NAME_LENGTH);
  const world = oneLine(invite.worldName, MAX_WORLD_NAME_LENGTH);
  const role = roleLabel(invite.worldKind, invite.role);
  const expires = invite.expiresAt.toLocaleDateString("en-US", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return {
    kind: "WORLD_INVITE",
    // One email per link, however often the job is tried.
    periodKey: invite.sendKey,
    to: [invite.to],
    subject: `${inviter} invited you to ${world} on Loreum`,
    text: [
      `${inviter} invited you to join ${world} on Loreum as ${withArticle(role)}.`,
      `Accept the invite: ${invite.url}`,
      `The link works only for the Loreum account that uses ${invite.to}. It expires on ${expires} (UTC).`,
      [
        "To accept:",
        "1. Open the link.",
        `2. Sign in, or create a free account, with ${invite.to}.`,
        `3. Choose Join ${world}.`,
      ].join("\n"),
      "If you weren't expecting this invite, you can ignore this email.",
    ].join("\n\n"),
  };
}

/**
 * `value` on one line: control characters and line breaks become spaces,
 * runs of spaces become one, and it is cut to `max` characters.
 */
export function oneLine(value: string, max: number): string {
  const flat = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}
