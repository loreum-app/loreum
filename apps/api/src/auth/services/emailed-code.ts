import { HttpException, HttpStatus } from "@nestjs/common";
import * as crypto from "crypto";

/**
 * The rules every 6-digit code Loreum emails follows: the code that proves
 * an account's address (EmailVerificationService) and the one that lets an
 * account with another address accept an invite (InviteCodes).
 */

/** How long a code works after it is sent. */
export const CODE_TTL_MS = 15 * 60 * 1000;
/** Wrong codes an account may enter before the code stops working. */
export const MAX_CODE_ATTEMPTS = 5;
/** The wait before another code can be sent to the same address. */
export const RESEND_WAIT_MS = 60 * 1000;
/**
 * Codes one account may have sent in an hour: to verify its address, or for
 * one invite.
 */
export const MAX_SENDS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;

export interface SendWindow {
  sendsInWindow: number;
  windowStartedAt: Date;
}

export function newCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/** A code as stored: an HMAC keyed with the server secret, for one `purpose`. */
export function hashCode(
  secret: string,
  purpose: string,
  code: string,
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${purpose}:${code}`)
    .digest("base64url");
}

/** Compares two code hashes in constant time. */
export function sameCodeHash(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * Counts one more send after `previous`, or refuses it with 429 past the
 * hourly limit, or within a minute of a code to the same address.
 */
export function countSend(
  previous: (SendWindow & { sentAt: Date }) | null,
  sameAddress: boolean,
  now: Date,
): SendWindow {
  if (!previous) return { sendsInWindow: 1, windowStartedAt: now };
  const sinceLast = now.getTime() - previous.sentAt.getTime();
  if (sameAddress && sinceLast < RESEND_WAIT_MS) {
    throw tooSoon(RESEND_WAIT_MS - sinceLast);
  }
  const windowAge = now.getTime() - previous.windowStartedAt.getTime();
  if (windowAge >= HOUR_MS) return { sendsInWindow: 1, windowStartedAt: now };
  if (previous.sendsInWindow >= MAX_SENDS_PER_HOUR) {
    throw tooSoon(HOUR_MS - windowAge);
  }
  return {
    sendsInWindow: previous.sendsInWindow + 1,
    windowStartedAt: previous.windowStartedAt,
  };
}

function tooSoon(waitMs: number): HttpException {
  const seconds = Math.ceil(waitMs / 1000);
  return new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      error: "code_rate_limited",
      message: `Wait ${seconds} seconds before sending another code.`,
      retryAfterSeconds: seconds,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
