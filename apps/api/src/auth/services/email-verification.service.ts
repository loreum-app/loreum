import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import * as crypto from "crypto";
import type { EmailVerificationStatus } from "@loreum/types";
import { AppConfig } from "../../config/app.config";
import { PrismaService } from "../../prisma/prisma.service";
import type { OutgoingMessage } from "../../mail/outbound-mail";
import { OAUTH_PROVIDER_NAMES } from "../oauth/providers";
import { lockEmail, providersOfVerifiedAccounts } from "./verified-email";

/** How long a code works after it is sent. */
export const CODE_TTL_MS = 15 * 60 * 1000;
/** Wrong codes an account may enter before the code stops working. */
export const MAX_CODE_ATTEMPTS = 5;
/** The wait before another code can be sent to the same address. */
export const RESEND_WAIT_MS = 60 * 1000;
/** Codes one account may have sent in an hour, to any addresses. */
export const MAX_SENDS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Proves that an account receives mail at its address with a 6-digit code
 * emailed to it. Accounts created through Discord or LinkedIn need this:
 * Loreum does not trust those providers' verification. The code is stored
 * only as an HMAC keyed with the server secret and compared in constant
 * time. A code expires after 15 minutes and after 5 wrong tries, and an
 * account can have at most one code sent a minute to the same address, and
 * 5 an hour in all. The email holds the code and no link.
 */
@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger(EmailVerificationService.name);

  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private events: EventEmitter2,
  ) {}

  async status(userId: string): Promise<EmailVerificationStatus> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        email: true,
        emailVerified: true,
        emailVerification: { select: { email: true, sentAt: true } },
      },
    });
    const pending = user.emailVerification;
    return {
      email: user.email,
      verified: user.emailVerified,
      codeSentAt:
        pending && pending.email === user.email
          ? pending.sentAt.toISOString()
          : null,
    };
  }

  /**
   * Emails a new code to the account's address, replacing any earlier one.
   * Refused with 429 while the account must wait, and with 409 once the
   * address is verified.
   */
  async sendCode(userId: string, now = new Date()): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        email: true,
        emailVerified: true,
        emailVerification: true,
      },
    });
    if (user.emailVerified) {
      throw new ConflictException("Your email address is already verified.");
    }
    const previous = user.emailVerification;
    let sendsInWindow = 1;
    let windowStartedAt = now;
    if (previous) {
      const sinceLast = now.getTime() - previous.sentAt.getTime();
      if (previous.email === user.email && sinceLast < RESEND_WAIT_MS) {
        throw tooSoon(RESEND_WAIT_MS - sinceLast);
      }
      const windowAge = now.getTime() - previous.windowStartedAt.getTime();
      if (windowAge < HOUR_MS) {
        if (previous.sendsInWindow >= MAX_SENDS_PER_HOUR) {
          throw tooSoon(HOUR_MS - windowAge);
        }
        sendsInWindow = previous.sendsInWindow + 1;
        windowStartedAt = previous.windowStartedAt;
      }
    }

    const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
    const row = {
      email: user.email,
      codeHash: this.hash(userId, user.email, code),
      expiresAt: new Date(now.getTime() + CODE_TTL_MS),
      attempts: 0,
      sentAt: now,
      sendsInWindow,
      windowStartedAt,
    };
    await this.prisma.emailVerification.upsert({
      where: { userId },
      create: { userId, ...row },
      update: row,
    });

    if (!this.config.mail.smtp && !this.config.isProduction) {
      // Development without SMTP: OutboundMail only logs the subject.
      this.logger.log(`Verification code for ${user.email}: ${code}`);
    }
    this.events.emit("email.send", {
      kind: "EMAIL_VERIFICATION_CODE",
      // One email per code, however often the job is tried.
      periodKey: `${userId}:${now.toISOString()}`,
      to: [user.email],
      // outbound_emails records the subject, so it does not hold the code.
      subject: "Your Loreum verification code",
      // Plain text with no address or link in it, so nothing in the email
      // signs anyone in or can be followed by mistake.
      text: [
        `Your Loreum verification code is ${code}.`,
        "Enter it on the page that asked for it. It works for 15 minutes.",
        "If you didn't create a Loreum account, you can ignore this email.",
      ].join("\n\n"),
    } satisfies OutgoingMessage);
  }

  /**
   * Marks the address verified when `code` is the code last sent to it.
   * A wrong code counts toward the limit; an expired one, a used-up one, or
   * one sent to an address the account no longer has is refused with a
   * request to send a new code. The right code is refused with 409 when
   * another account has already verified the address, so nobody ends up with
   * two accounts; only someone who reads that mail learns of the other one.
   */
  async verify(userId: string, code: string, now = new Date()): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, emailVerified: true, emailVerification: true },
    });
    if (user.emailVerified) return;
    const pending = user.emailVerification;
    if (
      !pending ||
      pending.email !== user.email ||
      pending.expiresAt <= now ||
      pending.attempts >= MAX_CODE_ATTEMPTS
    ) {
      throw new BadRequestException({
        statusCode: 400,
        error: "code_expired",
        message: "That code no longer works. Send a new one.",
      });
    }
    // Count the attempt before comparing, in one conditional update, so
    // parallel requests get at most MAX_CODE_ATTEMPTS comparisons between
    // them. Checking the count first and incrementing after a wrong guess
    // would let every request that read the old count compare a code.
    const claimed = await this.prisma.emailVerification.updateMany({
      where: {
        userId,
        codeHash: pending.codeHash,
        attempts: { lt: MAX_CODE_ATTEMPTS },
        expiresAt: { gt: now },
      },
      data: { attempts: { increment: 1 } },
    });
    if (claimed.count === 0) {
      throw new BadRequestException({
        statusCode: 400,
        error: "code_expired",
        message: "That code no longer works. Send a new one.",
      });
    }
    if (!safeEqual(pending.codeHash, this.hash(userId, user.email, code))) {
      const left = MAX_CODE_ATTEMPTS - pending.attempts - 1;
      throw new BadRequestException({
        statusCode: 400,
        error: left > 0 ? "code_wrong" : "code_expired",
        message:
          left > 0
            ? "That code isn't right. Check the email and try again."
            : "That code no longer works. Send a new one.",
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await lockEmail(tx, pending.email);
      const existing = await providersOfVerifiedAccounts(tx, pending.email);
      // A parallel request with the same code may have verified this account.
      const { emailVerified } = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { emailVerified: true },
      });
      if (emailVerified) return;
      if (existing.length > 0) {
        const names = existing.map(
          (provider) => OAUTH_PROVIDER_NAMES[provider],
        );
        throw new ConflictException({
          statusCode: 409,
          error: "account_exists",
          message: `This email already belongs to a Loreum account that signs in with ${names.join(" or ")}. Sign out and sign in to that account, or change the address here.`,
        });
      }
      // Conditional on the address, so a change made meanwhile is not
      // marked verified by the code sent to the old one.
      await tx.user.updateMany({
        where: { id: userId, email: pending.email },
        data: { emailVerified: true },
      });
      await tx.emailVerification.deleteMany({ where: { userId } });
    });
  }

  /**
   * Changes the address of an account that has not verified it, and sends
   * a code to the new one. The hourly limit on codes still applies, so
   * changing the address does not lift it.
   */
  async changeEmail(userId: string, email: string): Promise<void> {
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId, emailVerified: false },
      data: { email },
    });
    if (count === 0) {
      throw new ConflictException("Your email address is already verified.");
    }
    await this.sendCode(userId);
  }

  private hash(userId: string, email: string, code: string): string {
    return crypto
      .createHmac("sha256", this.config.jwt.secret)
      .update(`email-verification:${userId}:${email}:${code}`)
      .digest("base64url");
  }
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

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
