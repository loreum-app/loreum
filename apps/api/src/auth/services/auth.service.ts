import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as crypto from "crypto";
import { PrismaService } from "../../prisma/prisma.service";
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
import {
  isOAuthProvider,
  OAUTH_PROVIDERS,
  trustsEmailVerification,
} from "../oauth/providers";
import { EmailVerificationService } from "./email-verification.service";
import { generateUniqueUsername } from "../../common/utils/slug";

/**
 * How long after a rotation the token it replaced still works, in seconds,
 * answered with the newest token: enough for requests that were in flight
 * in other tabs and for a browser whose rotation response was lost.
 */
const TOKEN_REUSE_GRACE_SECONDS = 60;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private config: AppConfig,
    private emailVerification: EmailVerificationService,
  ) {}

  // ---------------------------------------------------------------------------
  // OAuth sign-in and linked sign-in methods
  // ---------------------------------------------------------------------------

  /**
   * Signs in with a provider account. Each provider account is its own
   * Loreum account: a provider account seen before signs in its account,
   * and one never seen creates a new account, whatever its email. Nothing
   * is ever linked or joined by email. When other accounts give the same
   * address, the user first confirms that they want a new account
   * (`confirm-signup`, see PendingSignup); `confirmedNewAccount` is set once
   * they have.
   *
   * A new account's address counts as verified only when Google verified
   * it. Any other new account is sent a code (EmailVerificationService) and
   * can do nothing else until it enters it.
   */
  async handleOAuthLogin(
    profile: OAuthUserData,
    ipAddress?: string,
    userAgent?: string,
    confirmedNewAccount = false,
  ): Promise<OAuthLoginResult> {
    const user = await this.resolveSignIn(profile, confirmedNewAccount);
    if (typeof user === "string") return { kind: "refused", reason: user };
    if ("kind" in user) return user;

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

  /**
   * Creates the account of a pending signup the user confirmed. Refused
   * when the provider account has an account by now: the confirmation was
   * already used, or the user signed up in another tab.
   */
  async confirmSignup(
    profile: OAuthUserData,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<OAuthLoginResult & { kind: "signed-in" }> {
    if (await this.findIdentity(profile)) throw alreadyCreated();
    const result = await this.handleOAuthLogin(
      profile,
      ipAddress,
      userAgent,
      true,
    );
    if (result.kind !== "signed-in") throw alreadyCreated();
    return result;
  }

  /** The providers of the accounts whose address is `email`, any case. */
  async providersOfAccountsWithEmail(email: string): Promise<OAuthProvider[]> {
    const rows = await this.prisma.$queryRaw<{ provider: string }[]>`
      SELECT DISTINCT a."provider" FROM "accounts" a
      JOIN "users" u ON u."id" = a."userId"
      WHERE lower(u."email") = lower(${email})
    `;
    const found = new Set(rows.map((row) => row.provider));
    return OAUTH_PROVIDERS.filter((provider) => found.has(provider));
  }

  private async resolveSignIn(
    profile: OAuthUserData,
    confirmedNewAccount: boolean,
  ): Promise<
    User | { kind: "confirm-signup"; email: string } | OAuthSignInRefusal
  > {
    const linked = await this.findIdentity(profile);
    if (linked) {
      if (confirmedNewAccount) return linked.user;
      return this.markVerifiedByProvider(linked.user, profile);
    }

    if (!profile.email) return "email_missing";
    if (
      !confirmedNewAccount &&
      (await this.providersOfAccountsWithEmail(profile.email)).length > 0
    ) {
      return { kind: "confirm-signup", email: profile.email };
    }

    const username = await generateUniqueUsername(
      this.prisma,
      profile.name || profile.email.split("@")[0] || "user",
    );
    let user: User;
    try {
      user = await this.prisma.user.create({
        data: {
          email: profile.email,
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
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Two first sign-ins with the same provider account at once (a double
      // click): the loser finds the account the winner just created. A
      // confirmation that loses is refused by confirmSignup's caller.
      const created = await this.findIdentity(profile);
      if (!created || confirmedNewAccount) throw alreadyCreated();
      return created.user;
    }
    this.logger.log(
      `New user created: ${user.username} via ${profile.provider}`,
    );
    if (!user.emailVerified) {
      // The account can ask for another code from the page it lands on, so
      // a failure here is logged, not fatal.
      await this.emailVerification
        .sendCode(user.id)
        .catch((error: unknown) =>
          this.logger.error(
            `Could not send ${user.username} a verification code: ${(error as Error).message}`,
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
   * The user signed in by an auth cookie's token, or null when the token is
   * missing, forged, or its session has ended. For the OAuth callback, which
   * runs without JwtAuthGuard because sign-ins arrive with no session.
   */
  async userIdForSessionToken(token: unknown): Promise<string | null> {
    if (typeof token !== "string" || !token) return null;
    let payload: JwtPayload;
    try {
      // Expiry is enforced by the session, as in JwtStrategy.
      payload = this.jwtService.verify<JwtPayload>(token, {
        ignoreExpiration: true,
      });
    } catch {
      return null;
    }
    const session = await this.prisma.session.findUnique({
      where: { id: payload.sessionId },
      select: { userId: true, isValid: true, expiresAt: true },
    });
    if (
      !session ||
      !session.isValid ||
      session.expiresAt <= new Date() ||
      session.userId !== payload.sub
    ) {
      return null;
    }
    return session.userId;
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
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + this.config.session.ttlDays);
    return this.prisma.session.create({
      data: {
        userId,
        tokenFamily: crypto.randomUUID(),
        expiresAt,
        ipAddress,
        userAgent,
      },
    });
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

    if (new Date() > session.expiresAt) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { isValid: false },
      });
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
    const newExpiry = new Date();
    newExpiry.setDate(newExpiry.getDate() + this.config.session.ttlDays);

    await Promise.all([
      this.prisma.session.update({
        where: { id: session.id },
        data: {
          lastActiveAt: new Date(),
          expiresAt: newExpiry,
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
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { isValid: false },
    });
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

function alreadyCreated(): ConflictException {
  return new ConflictException(
    "This account was already created. Sign in to use it.",
  );
}
