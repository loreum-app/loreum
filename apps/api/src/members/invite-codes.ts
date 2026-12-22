import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import type { Tx } from "../audit/record-snapshot";
import {
  CODE_TTL_MS,
  countSend,
  hashCode,
  MAX_CODE_ATTEMPTS,
  newCode,
  sameCodeHash,
} from "../auth/services/emailed-code";
import { Clock } from "../common/clock";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { RedisThrottlerStorage } from "../throttle/redis-throttler-storage";

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Invite codes one address may receive in a day, from any accounts and
 * invites. It also bounds the guesses at codes sent to that address,
 * however many accounts guess.
 */
export const INVITE_CODES_PER_ADDRESS_PER_DAY = 10;
/**
 * How many of an address's daily codes one account may ask for, so nobody
 * else with the link can use up all of them alone.
 */
export const INVITE_CODES_PER_ACCOUNT_AND_ADDRESS_PER_DAY = 5;
/**
 * Invite codes one account may ask for in a day, for every address, so an
 * account can't have Loreum email many people who never signed up.
 */
export const INVITE_CODES_PER_ACCOUNT_PER_DAY = 10;

/**
 * The codes that let an account with another address accept an invite:
 * emailed to the invited address, entered by the account that asked. Each
 * is stored only as a hash made for one invite and one account, so it works
 * for no other, and follows the same rules as an address code
 * (emailed-code.ts).
 */
@Injectable()
export class InviteCodes {
  private readonly logger = new Logger(InviteCodes.name);

  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private clock: Clock,
    private limits: RedisThrottlerStorage,
  ) {}

  /**
   * Makes a new code, which replaces the account's earlier one for the
   * invite. The caller holds the owner's account lock, so parallel requests
   * are counted one at a time, and emails the code after `tx` commits.
   */
  async create(
    tx: Tx,
    invite: { id: string; email: string },
    userId: string,
  ): Promise<{ code: string; sentAt: Date }> {
    const now = this.clock.now();
    const key = { inviteId_userId: { inviteId: invite.id, userId } };
    const previous = await tx.inviteCode.findUnique({ where: key });
    const window = countSend(previous, true, now);
    await this.countTowardDailyLimits(invite.email, userId);
    const code = newCode();
    const row = {
      codeHash: this.hash(invite.id, userId, code),
      expiresAt: new Date(now.getTime() + CODE_TTL_MS),
      attempts: 0,
      sentAt: now,
      ...window,
    };
    await tx.inviteCode.upsert({
      where: key,
      create: { inviteId: invite.id, userId, ...row },
      update: row,
    });
    if (!this.config.mail.smtp && !this.config.isProduction) {
      // Development without SMTP: OutboundMail only logs the subject.
      this.logger.log(`Invite code for ${invite.email}: ${code}`);
    }
    return { code, sentAt: now };
  }

  /**
   * Counts one code against the daily limits, the account's own first, so a
   * request the account may not make uses up none of the address's codes.
   */
  private async countTowardDailyLimits(
    email: string,
    userId: string,
  ): Promise<void> {
    const reserve = (key: string, limit: number) =>
      this.limits.reserve(key, 1, DAY_MS, limit, "invite-codes");
    const address = addressLimitKey(email);
    const account = `account:${userId}`;
    if (
      !(await reserve(account, INVITE_CODES_PER_ACCOUNT_PER_DAY)) ||
      !(await reserve(
        `${account}:${address}`,
        INVITE_CODES_PER_ACCOUNT_AND_ADDRESS_PER_DAY,
      ))
    ) {
      throw new HttpException(
        "You've asked for as many codes as Loreum sends one account in a day. Try again tomorrow.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (!(await reserve(address, INVITE_CODES_PER_ADDRESS_PER_DAY))) {
      throw new HttpException(
        "This address has had as many codes as Loreum sends in a day. Try again tomorrow.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Whether the account has a code for the invite that still works. */
  async pending(inviteId: string, userId: string): Promise<boolean> {
    const count = await this.prisma.inviteCode.count({
      where: { inviteId, userId, ...this.working() },
    });
    return count > 0;
  }

  /**
   * Checks a code and returns its hash for `consume`. Runs outside the
   * transaction that accepts the invite, so a refused try stays counted.
   */
  async check(inviteId: string, userId: string, code: string): Promise<string> {
    const pending = await this.prisma.inviteCode.findUnique({
      where: { inviteId_userId: { inviteId, userId } },
      select: { codeHash: true },
    });
    if (!pending) throw expired();
    // Counted before comparing, in one conditional update, so parallel
    // requests get at most MAX_CODE_ATTEMPTS comparisons between them.
    const [claimed] = await this.prisma.inviteCode.updateManyAndReturn({
      where: {
        inviteId,
        userId,
        codeHash: pending.codeHash,
        ...this.working(),
      },
      data: { attempts: { increment: 1 } },
      select: { attempts: true },
    });
    if (!claimed) throw expired();
    if (!sameCodeHash(pending.codeHash, this.hash(inviteId, userId, code))) {
      if (claimed.attempts >= MAX_CODE_ATTEMPTS) throw expired();
      throw new BadRequestException({
        statusCode: 400,
        error: "code_wrong",
        message: "That code isn't right. Check the email and try again.",
      });
    }
    return pending.codeHash;
  }

  /**
   * Uses up a checked code inside the transaction that accepts the invite.
   * Refused when the code was used, replaced, or expired since the check. A
   * refusal later in the transaction leaves the code working.
   */
  async consume(
    tx: Tx,
    inviteId: string,
    userId: string,
    codeHash: string,
  ): Promise<void> {
    const { count } = await tx.inviteCode.deleteMany({
      where: {
        inviteId,
        userId,
        codeHash,
        expiresAt: { gt: this.clock.now() },
      },
    });
    if (count !== 1) throw expired();
  }

  private working() {
    return {
      attempts: { lt: MAX_CODE_ATTEMPTS },
      expiresAt: { gt: this.clock.now() },
    };
  }

  private hash(inviteId: string, userId: string, code: string): string {
    return hashCode(
      this.config.jwt.secret,
      `invite-code:${inviteId}:${userId}`,
      code,
    );
  }
}

function expired(): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    error: "code_expired",
    message: "That code no longer works. Send a new one.",
  });
}

/**
 * The key that counts emails to an address toward a daily limit: a hash, so
 * the storage holds no address, made without any +tag, so sam+1@ and sam+2@
 * share sam@'s limit.
 */
export function addressLimitKey(email: string): string {
  return `address:${createHash("sha256").update(withoutTag(email)).digest("hex")}`;
}

function withoutTag(email: string): string {
  const at = email.lastIndexOf("@");
  const plus = email.indexOf("+");
  return plus > 0 && plus < at ? email.slice(0, plus) + email.slice(at) : email;
}
