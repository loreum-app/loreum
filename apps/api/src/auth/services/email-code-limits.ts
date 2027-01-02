import { HttpException, HttpStatus } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { Prisma } from "../../../generated/prisma/client";

/*
 * Daily limits on the codes Loreum emails, counted in Postgres in the
 * transaction that stores the code: a refused or failed request counts
 * nothing, and the limits hold while Redis is down.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Codes of one kind an address may receive in a day, from any accounts. It
 * also bounds the guesses at codes sent to that address, however many
 * accounts guess.
 */
export const CODES_PER_ADDRESS_PER_DAY = 10;
/**
 * How many of an address's daily codes one account may ask for, so nobody
 * else can use up all of them alone.
 */
export const CODES_PER_ACCOUNT_AND_ADDRESS_PER_DAY = 5;
/**
 * Codes of one kind an account may ask for in a day, for every address, so an
 * account can't have Loreum email many people who never signed up.
 */
export const CODES_PER_ACCOUNT_PER_DAY = 10;

/** Codes that prove an account's address, and codes that accept an invite. */
export type EmailedCodeKind = "address" | "invite";

/** Counts one code against its three daily limits, or refuses it with 429. */
export async function countTowardDailyLimits(
  tx: Prisma.TransactionClient,
  code: { kind: EmailedCodeKind; email: string; userId: string; now: Date },
): Promise<void> {
  const account = `${code.kind}:account:${code.userId}`;
  const address = addressLimitKey(code.email);
  const count = (key: string, limit: number) =>
    countWithin(tx, key, limit, code.now);
  if (
    !(await count(account, CODES_PER_ACCOUNT_PER_DAY)) ||
    !(await count(
      `${account}:${address}`,
      CODES_PER_ACCOUNT_AND_ADDRESS_PER_DAY,
    ))
  ) {
    throw refused(
      "You've asked for as many codes as Loreum sends one account in a day. Try again tomorrow.",
    );
  }
  if (!(await count(`${code.kind}:${address}`, CODES_PER_ADDRESS_PER_DAY))) {
    throw refused(
      "This address has had as many codes as Loreum sends in a day. Try again tomorrow.",
    );
  }
}

/** Deletes counts whose day is over. Returns how many. */
export async function pruneEmailCodeLimits(
  db: Prisma.TransactionClient,
  now = new Date(),
): Promise<number> {
  const { count } = await db.emailCodeLimit.deleteMany({
    where: { windowStartedAt: { lte: new Date(now.getTime() - DAY_MS) } },
  });
  return count;
}

/**
 * The key that counts emails to an address toward a daily limit: a hash, so
 * the storage holds no address, made in lower case and without any +tag, so
 * sam+1@ and Sam+2@ share sam@'s limit.
 */
export function addressLimitKey(email: string): string {
  return `address:${createHash("sha256")
    .update(withoutTag(email.toLowerCase()))
    .digest("hex")}`;
}

/** Counts one in the day that started with the key's first, if it fits. */
async function countWithin(
  tx: Prisma.TransactionClient,
  key: string,
  limit: number,
  now: Date,
): Promise<boolean> {
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const rows = await tx.$queryRaw<unknown[]>`
    INSERT INTO "email_code_limits" AS counted ("key", "count", "windowStartedAt")
    VALUES (${key}, 1, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN counted."windowStartedAt" <= ${dayAgo} THEN 1 ELSE counted."count" + 1 END,
      "windowStartedAt" = CASE WHEN counted."windowStartedAt" <= ${dayAgo} THEN ${now} ELSE counted."windowStartedAt" END
    WHERE counted."count" < ${limit} OR counted."windowStartedAt" <= ${dayAgo}
    RETURNING 1`;
  return rows.length === 1;
}

function refused(message: string): HttpException {
  return new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      error: "code_rate_limited",
      message,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

function withoutTag(email: string): string {
  const at = email.lastIndexOf("@");
  const plus = email.indexOf("+");
  return plus > 0 && plus < at ? email.slice(0, plus) + email.slice(at) : email;
}
