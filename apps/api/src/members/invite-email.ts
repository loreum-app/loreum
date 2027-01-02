import { randomUUID } from "crypto";
import { Injectable } from "@nestjs/common";
import type { MemberRole, WorldKind } from "../../generated/prisma/client";
import { Clock } from "../common/clock";
import type { OutgoingMessage } from "../mail/outbound-mail";
import { PrismaService } from "../prisma/prisma.service";
import { roleLabel, withArticle } from "./member-labels";

/** Longest inviter name an invite email quotes. */
export const MAX_INVITER_NAME_LENGTH = 60;
/** Longest world name an invite email quotes. */
export const MAX_WORLD_NAME_LENGTH = 80;

export interface InviteEmail {
  /** Names this email in outbound_emails; one per send (see newInviteSendKey). */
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
  /** The sign-in providers that are on, by name. */
  signInProviders: string[];
}

/**
 * The email that carries an invite link. Plain text. Only the inviter's
 * display name and the world's name come from users. Each is put on one
 * line and cut to a length, and a name that holds a link, an address, or a
 * phone number, however it is written, is replaced with neutral words, so
 * the email can't carry the inviter's own message or link. The subject is
 * the same for every invite: it is what someone reads first, and
 * outbound_emails records it.
 */
export function inviteEmail(invite: InviteEmail): OutgoingMessage {
  const inviter =
    safeName(invite.inviterName, MAX_INVITER_NAME_LENGTH) ?? "A Loreum user";
  const worldName = safeName(invite.worldName, MAX_WORLD_NAME_LENGTH);
  const world = worldName ?? "a world";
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
    subject: "You have an invite on Loreum",
    text: [
      `${inviter} invited you to join ${world} on Loreum as ${withArticle(role)}.`,
      `Accept the invite: ${invite.url}`,
      `The invite is for ${invite.to} and expires on ${expires} (UTC).`,
      [
        "To accept:",
        "1. Open the link.",
        invite.signInProviders.length > 0
          ? `2. Sign in, or create a free account, with ${oneOf(invite.signInProviders)}.`
          : "2. Sign in, or create a free account.",
        worldName ? `3. Choose Join ${worldName}.` : "3. Choose Join.",
      ].join("\n"),
      `If your Loreum account uses another address, the invite page can email a code to ${invite.to}. Enter it there to join.`,
      "If you weren't expecting this invite, you can ignore this email.",
    ].join("\n\n"),
  };
}

/** "Google", "Google or Discord", or "Google, Discord, or LinkedIn". */
function oneOf(names: string[]): string {
  if (names.length < 3) return names.join(" or ");
  return `${names.slice(0, -1).join(", ")}, or ${names.at(-1)}`;
}

/**
 * The email that carries the code letting an account with another address
 * accept an invite. It holds no link, and the subject, which is recorded in
 * outbound_emails, doesn't hold the code.
 */
export function inviteCodeEmail(message: {
  /** Names this email in outbound_emails; one per code. */
  sendKey: string;
  /** The invited address. */
  to: string;
  worldName: string;
  code: string;
}): OutgoingMessage {
  const world = safeName(message.worldName, MAX_WORLD_NAME_LENGTH) ?? "a world";
  return {
    kind: "INVITE_CODE",
    periodKey: message.sendKey,
    to: [message.to],
    subject: "Your Loreum invite code",
    text: [
      `Your code to join ${world} on Loreum is ${message.code}.`,
      "Enter it on the invite page to join with the account you're signed in to. It works for 10 minutes.",
      "If you didn't ask for this code, don't share it. Someone else may have your invite link, and they can't join without the code.",
    ].join("\n\n"),
  };
}

/**
 * A new name for one email of an invite's link, kept in outbound_emails as
 * its periodKey. OutboundMail sends at most one email per name, so each
 * resend needs its own. Holds part of the link's hash, never the link.
 */
export function newInviteSendKey(invite: {
  id: string;
  tokenHash: string;
}): string {
  return `${inviteSendKeyPrefix(invite.id)}${invite.tokenHash.slice(0, 16)}:${randomUUID()}`;
}

/** What the names of an invite's emails start with. */
export function inviteSendKeyPrefix(inviteId: string): string {
  return `${inviteId}:`;
}

/**
 * Whether a queued invite email still carries the invite's link: the invite
 * is open and its link is the one the email was made for. A try after the
 * invite was revoked, replaced, or used sends nothing.
 */
@Injectable()
export class CurrentInviteEmails {
  constructor(
    private prisma: PrismaService,
    private clock: Clock,
  ) {}

  async isCurrent(sendKey: string | null): Promise<boolean> {
    const [inviteId, hashStart] = sendKey?.split(":") ?? [];
    if (!inviteId || !hashStart) return false;
    const invite = await this.prisma.worldInvite.findUnique({
      where: { id: inviteId },
      select: {
        tokenHash: true,
        email: true,
        revokedAt: true,
        expiresAt: true,
        uses: true,
        maxUses: true,
      },
    });
    return (
      invite !== null &&
      invite.email !== null &&
      invite.revokedAt === null &&
      invite.uses < invite.maxUses &&
      invite.expiresAt > this.clock.now() &&
      invite.tokenHash.startsWith(hashStart)
    );
  }
}

// Characters that change how text displays without showing: bidirectional
// controls and marks, and zero-width characters.
const INVISIBLE =
  /[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

/**
 * What a mail client turns into a link: a URL with a scheme, a www. name,
 * an email address, or a domain such as evil-prizes.com. "St. Mary's" and
 * "Dr. Vane" have a space after the dot, so they stay.
 */
const LINKABLE = [
  /\b[a-z][a-z0-9+.-]*:\/\//i,
  /\b(?:mailto|tel|sms|javascript|data):/i,
  /\bwww\./i,
  /[^\s@]+@[^\s@]+\.[^\s@]+/,
  // In any alphabet, and with the other full stops that browsers read as dots.
  /[\p{L}\p{N}-][.\u3002\uff0e\uff61]\p{L}{2,}/u,
];

/** Links written so that a person, and no mail client, puts them together. */
const DISGUISED_LINK = [/\bhxxps?\b/i, /[[({]\s*(?:\.|dot)\s*[\])}]/i];

/**
 * Seven digits or more in any script, with what people write between the
 * digits of a phone number. A comma is left out, so 1,000,000 stays.
 */
const PHONE_NUMBER = /\p{Nd}(?:[\s().+/\u2010-\u2015-]*\p{Nd}){6,}/u;

const UNSAFE = [...LINKABLE, ...DISGUISED_LINK, PHONE_NUMBER];

/**
 * `value` as one line for an email: control and invisible characters
 * removed, line breaks and runs of spaces made one space, and cut to `max`
 * characters. Null when it is empty or holds a link, an address, or a phone
 * number; the caller then uses neutral words.
 */
export function safeName(value: string, max: number): string | null {
  const flat = value
    .replace(INVISIBLE, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (flat === "" || UNSAFE.some((pattern) => pattern.test(flat))) {
    return null;
  }
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}
