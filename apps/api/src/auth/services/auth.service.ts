import {
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as crypto from "crypto";
import { PrismaService } from "../../prisma/prisma.service";
import { AccessChanges } from "../../collab/access-changes";
import { EntitlementsService } from "../../billing/entitlements.service";
import { AppConfig } from "../../config/app.config";
import type { OAuthProvider } from "@loreum/types";
import { Prisma, User } from "../../../generated/prisma/client";
import {
  JwtPayload,
  AuthUser,
  OAuthUserData,
  OAuthLoginResult,
  OAuthSignInRefusal,
} from "../types/jwt.types";
import { isOAuthProvider, trustsEmailVerification } from "../oauth/providers";
import { EmailVerificationService } from "./email-verification.service";
import { lockEmail, providersOfVerifiedAccounts } from "./verified-email";
import { generateUniqueUsername } from "../../common/utils/slug";

/**
 * How long after a rotation the token it replaced still works, in seconds,
 * answered with the newest token: enough for requests that were in flight
 * in other tabs and for a browser whose rotation response was lost.
 */
const TOKEN_REUSE_GRACE_SECONDS = 60;
/**
 * How long a session lasts however often it is used: twice a year, each
 * browser signs in again.
 */
const SESSION_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private config: AppConfig,
    private emailVerification: EmailVerificationService,
    private accessChanges: AccessChanges,
    private entitlements: EntitlementsService,
  ) {}

  // ---------------------------------------------------------------------------
  // OAuth sign-in and linked sign-in methods
  // ---------------------------------------------------------------------------

  /**
   * Signs in with a provider account. Each provider account is its own
   * Loreum account: a provider account seen before signs in its account,
   * and nothing is ever linked or joined by email.
   *
   * A provider account never seen before creates a new account, unless an
   * account that signs in with a provider has verified the same address (in
   * any case). Then the sign-in is refused and nothing is created, so a user
   * who picks another provider by mistake is sent back to the one they used.
   * The refusal names the existing account's providers only when the
   * signing-in provider says it verified the address: a provider account
   * carrying someone else's address must not learn how that person signs
   * in. Accounts that never verified the address do not block, or anyone
   * could claim an address first and lock its owner out.
   *
   * A new account's address counts as verified only when Google verified
   * it. Any other new account is sent a code (EmailVerificationService) and
   * can do nothing else until it enters it.
   */
  async handleOAuthLogin(
    profile: OAuthUserData,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<OAuthLoginResult> {
    const user = await this.resolveSignIn(profile);
    if ("reason" in user) return { kind: "refused", ...user };

    const session = await this.createSession(user.id, ipAddress, userAgent);
    const token = this.signSessionToken(user, session);
    await this.prisma.session.update({
      where: { id: session.id },
      data: { lastTokenIat: this.issuedAt(token) },
    });

    return {
      kind: "signed-in",
      user: {
        id: user.id,
        email: user.email,
        emailVerified: user.emailVerified,
        roles: user.roles,
        sessionId: session.id,
      },
      token,
    };
  }

  /** See handleOAuthLogin for the rules. */
  private async resolveSignIn(
    profile: OAuthUserData,
  ): Promise<User | OAuthSignInRefusal> {
    const linked = await this.findIdentity(profile);
    if (linked) return this.markVerifiedByProvider(linked.user, profile);

    if (!profile.email) return { reason: "email_missing" };
    const email = profile.email;
    const username = await generateUniqueUsername(
      this.prisma,
      profile.name || email.split("@")[0] || "user",
    );
    let user: User;
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await lockEmail(tx, email);
        const existingProviders = await providersOfVerifiedAccounts(tx, email);
        if (existingProviders.length > 0) {
          return {
            reason: "account_exists" as const,
            existingProviders: profile.emailVerified ? existingProviders : [],
          };
        }
        return tx.user.create({
          data: {
            email,
            emailVerified: verifiedByProvider(profile),
            name: profile.name,
            username,
            avatarUrl: profile.avatarUrl,
            profile: { create: {} },
            preferences: { create: {} },
            accounts: {
              create: {
                provider: profile.provider,
                providerAccountId: profile.providerId,
              },
            },
          },
        });
      });
      if ("reason" in created) {
        // The other of two first sign-ins with this provider account (a
        // double click) may have just created the account that is in the way.
        const own = await this.findIdentity(profile);
        return own ? own.user : created;
      }
      user = created;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Two first sign-ins with the same provider account at once (a double
      // click): the loser finds the account the winner just created.
      const created = await this.findIdentity(profile);
      if (!created) throw error;
      return created.user;
    }
    this.logger.log(`New user created: ${user.id} via ${profile.provider}`);
    if (!user.emailVerified) {
      // The account can ask for another code from the page it lands on, so
      // a failure here is logged, not fatal.
      await this.emailVerification
        .sendCode(user.id)
        .catch((error: unknown) =>
          this.logger.error(
            `Could not send user ${user.id} a verification code: ${(error as Error).message}`,
          ),
        );
    }
    return user;
  }

  /**
   * Marks an account's address verified when Google says it verified that
   * address. Covers accounts that 0.11.2 created during the 0.12.0 cutover
   * without the mark.
   */
  private async markVerifiedByProvider(
    user: User,
    profile: OAuthUserData,
  ): Promise<User> {
    if (
      user.emailVerified ||
      !verifiedByProvider(profile) ||
      profile.email?.toLowerCase() !== user.email.toLowerCase()
    ) {
      return user;
    }
    return this.prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true },
    });
  }

  async signInProvider(userId: string): Promise<OAuthProvider | null> {
    const account = await this.prisma.account.findFirst({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: { provider: true },
    });
    return account && isOAuthProvider(account.provider)
      ? account.provider
      : null;
  }

  /**
   * Ends the session of an auth cookie's token, when it has one that still
   * works. For a sign-in that replaces that cookie in the browser: nobody
   * could sign out of the old session from there any more.
   */
  async endReplacedSession(token: unknown): Promise<void> {
    if (typeof token !== "string" || !token) return;
    let payload: JwtPayload;
    try {
      // Expiry is enforced by the session, as in JwtStrategy.
      payload = this.jwtService.verify<JwtPayload>(token, {
        ignoreExpiration: true,
      });
    } catch {
      return;
    }
    const { count } = await this.prisma.session.updateMany({
      where: { id: payload.sessionId, userId: payload.sub, isValid: true },
      data: { isValid: false },
    });
    if (count) await this.accessChanges.publish({ userId: payload.sub });
  }

  private findIdentity(profile: OAuthUserData) {
    return this.prisma.account.findUnique({
      where: {
        provider_providerAccountId: {
          provider: profile.provider,
          providerAccountId: profile.providerId,
        },
      },
      include: { user: true },
    });
  }

  // ---------------------------------------------------------------------------
  // Session Management
  // ---------------------------------------------------------------------------

  /**
   * Starts a new session with its own token family. Every sign-in gets one,
   * even from a browser and address that already have a session: a private
   * window or a second machine behind the same router is a separate client,
   * and sharing a session would let one client's token rotation end the
   * other's.
   */
  async createSession(userId: string, ipAddress?: string, userAgent?: string) {
    const createdAt = new Date();
    return this.prisma.session.create({
      data: {
        userId,
        tokenFamily: crypto.randomUUID(),
        createdAt,
        expiresAt: this.sessionExpiry(createdAt),
        ipAddress,
        userAgent,
      },
    });
  }

  /**
   * When a session used now expires: SESSION_TTL_DAYS from now, and never
   * later than SESSION_MAX_AGE_MS after its sign-in.
   */
  private sessionExpiry(createdAt: Date): Date {
    const unused = new Date();
    unused.setDate(unused.getDate() + this.config.session.ttlDays);
    const end = new Date(createdAt.getTime() + SESSION_MAX_AGE_MS);
    return unused < end ? unused : end;
  }

  /**
   * Checks a session token and returns its user, with `newToken` when the
   * browser should store a different token.
   *
   * session.lastTokenIat is when the session's newest token was issued, and
   * previousTokenIat when the token the last rotation replaced was. A token
   * older than the newest is superseded. The one the last rotation replaced
   * is answered with the newest token for a short grace period, so requests
   * that were in flight during the rotation, and a browser whose rotation
   * response never arrived, carry on with the newest one. Any other
   * superseded token, or that one after the grace period, means a copy of
   * the cookie outlived a rotation, and the session is ended for everyone:
   * a token stolen earlier must not be upgraded by waiting for the next
   * rotation.
   *
   * An aged newest token is rotated. Parallel requests can all find it aged,
   * so the rotation is a compare-and-swap on lastTokenIat: only the request
   * that moves it forward returns a new token, and the others return none.
   * Otherwise the database could record a later rotation than the cookie the
   * browser kept, and the browser's token would count as superseded.
   */
  async validateAndRefreshToken(
    payload: JwtPayload,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<{ user: AuthUser; newToken?: string }> {
    const session = await this.prisma.session.findUnique({
      where: { id: payload.sessionId, isValid: true },
      include: { user: true },
    });

    if (!session) {
      throw new UnauthorizedException("Session not found");
    }

    // The second check ends a session whose expiry an older release moved past
    // the longest a session lasts.
    if (
      new Date() > session.expiresAt ||
      this.sessionExpiry(session.createdAt) <= new Date()
    ) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { isValid: false },
      });
      await this.accessChanges.publish({ userId: session.userId });
      throw new UnauthorizedException("Session expired");
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    const newestIat = session.lastTokenIat;
    const tokenIat = payload.iat;
    let newToken: string | undefined;

    if (newestIat !== null && tokenIat !== undefined && tokenIat < newestIat) {
      const justReplaced =
        tokenIat === session.previousTokenIat &&
        nowSeconds - newestIat <= TOKEN_REUSE_GRACE_SECONDS;
      if (!justReplaced) {
        await this.prisma.session.update({
          where: { id: session.id },
          data: { isValid: false },
        });
        await this.accessChanges.publish({ userId: session.userId });
        this.logger.warn(
          `Session ${session.id} ended: a superseded token was used`,
        );
        throw new UnauthorizedException(
          "Session invalidated due to token reuse",
        );
      }
      newToken = this.signSessionToken(session.user, session, newestIat);
    } else if (
      tokenIat !== undefined &&
      (nowSeconds - tokenIat) / 60 > this.config.jwt.rotationMinutes
    ) {
      const rotated = this.signSessionToken(session.user, session);
      const { count } = await this.prisma.session.updateMany({
        where: { id: session.id, isValid: true, lastTokenIat: newestIat },
        data: {
          lastTokenIat: this.issuedAt(rotated),
          previousTokenIat: tokenIat,
        },
      });
      if (count === 1) newToken = rotated;
    } else if (
      tokenIat !== undefined &&
      (newestIat === null || tokenIat > newestIat)
    ) {
      // A session from before reuse detection, or one an older release
      // moved backwards, starts tracking with the token it presents. The
      // condition keeps a concurrent rotation's newer value.
      await this.prisma.session.updateMany({
        where: {
          id: session.id,
          OR: [{ lastTokenIat: null }, { lastTokenIat: { lt: tokenIat } }],
        },
        data: { lastTokenIat: tokenIat },
      });
    }

    // Rolling session expiry + update last active
    await Promise.all([
      this.prisma.session.update({
        where: { id: session.id },
        data: {
          lastActiveAt: new Date(),
          expiresAt: this.sessionExpiry(session.createdAt),
          ...(ipAddress && { ipAddress }),
          ...(userAgent && { userAgent }),
        },
      }),
      this.prisma.user.update({
        where: { id: session.userId },
        data: { lastActiveAt: new Date() },
      }),
    ]);

    return {
      user: {
        id: session.user.id,
        email: session.user.email,
        emailVerified: session.user.emailVerified,
        roles: session.user.roles,
        sessionId: session.id,
      },
      newToken,
    };
  }

  async getUserProfile(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        username: true,
        name: true,
        avatarUrl: true,
        roles: true,
        emailVerified: true,
      },
    });

    return {
      id: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      signInProvider: await this.signInProvider(user.id),
      username: user.username,
      displayName: user.name,
      avatarUrl: user.avatarUrl,
      roles: user.roles,
      plan: await this.entitlements.shownPlan(user.id),
    };
  }

  /**
   * Active sessions as shown to their owner. tokenFamily and lastTokenIat drive
   * refresh-token replay detection and are never returned.
   */
  async getUserSessions(userId: string, currentSessionId?: string) {
    const sessions = await this.prisma.session.findMany({
      where: { userId, isValid: true, expiresAt: { gt: new Date() } },
      orderBy: { lastActiveAt: "desc" },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        lastActiveAt: true,
        expiresAt: true,
        createdAt: true,
      },
    });
    return sessions.map((session) => ({
      ...session,
      current: session.id === currentSessionId,
    }));
  }

  async invalidateSession(sessionId: string, userId?: string): Promise<void> {
    if (userId) {
      const session = await this.prisma.session.findUnique({
        where: { id: sessionId },
        select: { userId: true },
      });
      if (!session || session.userId !== userId) {
        throw new ForbiddenException("Cannot invalidate this session");
      }
    }
    const ended = await this.prisma.session.update({
      where: { id: sessionId },
      data: { isValid: false },
      select: { userId: true },
    });
    await this.accessChanges.publish({ userId: ended.userId });
  }

  async invalidateAllUserSessions(
    userId: string,
    exceptSessionId?: string,
  ): Promise<number> {
    const result = await this.prisma.session.updateMany({
      where: {
        userId,
        isValid: true,
        ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
      },
      data: { isValid: false },
    });
    await this.accessChanges.publish({ userId });
    return result.count;
  }

  // ---------------------------------------------------------------------------
  // JWT
  // ---------------------------------------------------------------------------

  generateJwt(payload: Omit<JwtPayload, "iat" | "exp">): string {
    return this.jwtService.sign(payload);
  }

  /**
   * A token for the session, issued now or, to re-send the session's newest
   * token, at that token's issue time.
   */
  private signSessionToken(
    user: Pick<User, "id" | "email" | "roles">,
    session: { id: string; tokenFamily: string },
    issuedAt?: number,
  ): string {
    const claims = {
      sub: user.id,
      email: user.email,
      roles: user.roles,
      sessionId: session.id,
      tokenFamily: session.tokenFamily,
    };
    return issuedAt === undefined
      ? this.generateJwt(claims)
      : this.jwtService.sign({ ...claims, iat: issuedAt });
  }

  private issuedAt(token: string): number {
    const { iat } = this.jwtService.decode<JwtPayload>(token);
    if (iat === undefined) throw new Error("Signed token has no iat");
    return iat;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

/** Whether the provider's verification of the profile's address is trusted. */
function verifiedByProvider(profile: OAuthUserData): boolean {
  return (
    trustsEmailVerification(profile.provider) &&
    profile.emailVerified &&
    profile.email !== null
  );
}
