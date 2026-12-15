import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as crypto from "crypto";
import { PrismaService } from "../../prisma/prisma.service";
import { AppConfig } from "../../config/app.config";
import type { SignInMethod } from "@loreum/types";
import { Prisma, User } from "../../../generated/prisma/client";
import {
  JwtPayload,
  AuthUser,
  OAuthUserData,
  OAuthLoginResult,
  OAuthLinkResult,
  OAuthSignInRefusal,
} from "../types/jwt.types";
import { enabledOAuthProviders, isOAuthProvider } from "../oauth/providers";
import { generateUniqueUsername } from "../../common/utils/slug";
import { isReleasedEmail, releasedEmailFor } from "../released-email";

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
  ) {}

  // ---------------------------------------------------------------------------
  // OAuth sign-in and linked sign-in methods
  // ---------------------------------------------------------------------------

  /**
   * Signs in with a provider account. A linked account signs in its user.
   * An unlinked one never joins an existing account, whatever its email:
   * providers differ in how far their "verified" flag can be trusted, and
   * linking happens only in the signed-in link flow (linkIdentity). It
   * creates a new account when its email is free, and is refused when an
   * account already holds the address. The one exception is an address
   * whose holder never proved it: see resolveSignInUser. A provider account
   * its user removed is refused too, so removing a compromised account
   * locks it out.
   */
  async handleOAuthLogin(
    profile: OAuthUserData,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<OAuthLoginResult> {
    const user = await this.resolveSignInUser(profile);
    if (typeof user === "string") return { kind: "refused", reason: user };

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
        roles: user.roles,
        sessionId: session.id,
      },
      token,
    };
  }

  /**
   * Only an address Google has verified proves ownership (see
   * provesEmailOwnership). An account created from any other provider holds
   * its address without proof, so someone could create one with another
   * person's address before that person signs up. When the person then
   * signs in with Google, they get a new account with their address, and
   * the unproven account is moved to a placeholder address
   * (releasedEmailFor): it keeps signing in with its own provider and is
   * not joined to theirs.
   */
  private async resolveSignInUser(
    profile: OAuthUserData,
  ): Promise<User | OAuthSignInRefusal> {
    const linked = await this.findIdentity(profile);
    if (linked) return linked.user;

    const removed = await this.prisma.removedSignInMethod.findUnique({
      where: {
        provider_providerAccountId: {
          provider: profile.provider,
          providerAccountId: profile.providerId,
        },
      },
      select: { id: true },
    });
    if (removed) return "method_removed";

    if (!profile.email) return "email_missing";
    if (!profile.emailVerified) return "email_unverified";

    const proven = provesEmailOwnership(profile);
    const holder = await this.findUserByEmail(profile.email);
    if (holder && (holder.emailVerified || !proven)) return "email_in_use";

    const username = await generateUniqueUsername(
      this.prisma,
      profile.name || profile.email.split("@")[0] || "user",
    );
    const email = profile.email;
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        if (holder) {
          // Conditional, so an account that proved or changed the address
          // meanwhile keeps it, and this sign-in is refused.
          const released = await tx.user.updateMany({
            where: { id: holder.id, email: holder.email, emailVerified: false },
            data: { email: releasedEmailFor(holder.id) },
          });
          if (released.count === 0) return null;
        }
        return tx.user.create({
          data: {
            email,
            emailVerified: proven,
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
      if (!user) return "email_in_use";
      if (holder) {
        this.logger.warn(
          `Moved ${holder.username} off an email address it never proved: ` +
            `${user.username} signed up with ${profile.provider}, which verified it`,
        );
      }
      this.logger.log(
        `New user created: ${user.username} via ${profile.provider}`,
      );
      return user;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Two first sign-ins with the same provider account at once (a double
      // click): the loser finds the account the winner just created.
      const created = await this.findIdentity(profile);
      if (created) return created.user;
      // Another account took or proved the address meanwhile.
      return "email_in_use";
    }
  }

  /**
   * Links a provider account to a signed-in user, whatever its email: the
   * user proved control of both by signing in to each. This is the only way
   * a provider account joins an existing user, and the only way a removed
   * one comes back; it clears the removal. Linking a Google account that
   * verified the user's own address marks the address as proven.
   */
  async linkIdentity(
    userId: string,
    profile: OAuthUserData,
  ): Promise<OAuthLinkResult> {
    const existing = await this.findIdentity(profile);
    if (existing) {
      return existing.userId === userId
        ? { kind: "linked" }
        : { kind: "refused", reason: "identity_taken" };
    }
    const sameProvider = await this.prisma.account.findFirst({
      where: { userId, provider: profile.provider },
      select: { id: true },
    });
    if (sameProvider) {
      return { kind: "refused", reason: "provider_already_linked" };
    }
    const steps: Prisma.PrismaPromise<unknown>[] = [
      this.prisma.account.create({
        data: {
          userId,
          provider: profile.provider,
          providerAccountId: profile.providerId,
        },
      }),
      this.prisma.removedSignInMethod.deleteMany({
        where: {
          provider: profile.provider,
          providerAccountId: profile.providerId,
        },
      }),
    ];
    if (provesEmailOwnership(profile)) {
      steps.push(
        this.prisma.user.updateMany({
          where: {
            id: userId,
            emailVerified: false,
            email: { equals: profile.email!, mode: "insensitive" },
          },
          data: { emailVerified: true },
        }),
      );
    }
    try {
      await this.prisma.$transaction(steps);
    } catch (error) {
      // Another flow got there first: it linked this provider account, to
      // this user or another, or linked a different account of the same
      // provider to this user (one account per provider for each user).
      if (isUniqueViolation(error)) {
        const winner = await this.findIdentity(profile);
        if (!winner) {
          return { kind: "refused", reason: "provider_already_linked" };
        }
        return winner.userId === userId
          ? { kind: "linked" }
          : { kind: "refused", reason: "identity_taken" };
      }
      throw error;
    }
    return { kind: "linked" };
  }

  async listSignInMethods(userId: string): Promise<SignInMethod[]> {
    const identities = await this.prisma.account.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: { id: true, provider: true, createdAt: true },
    });
    return identities.flatMap((identity) =>
      isOAuthProvider(identity.provider)
        ? [
            {
              id: identity.id,
              provider: identity.provider,
              linkedAt: identity.createdAt.toISOString(),
            },
          ]
        : [],
    );
  }

  /**
   * Removes a sign-in method and locks it out: the provider account is
   * recorded as removed, so it no longer signs in or creates an account,
   * and every other session of the user is signed out. Sessions are not tied to the provider
   * account that started them, and someone removing a method may be locking
   * out whoever holds it, so all of them go except the one making the
   * request. API keys and AI connections are not tied to a provider either
   * and stay. Returns how many sessions were signed out.
   *
   * At least one other method must remain whose provider this server has
   * configured: a method for a provider that is switched off cannot sign
   * in, so it does not count. The user's row is locked first so two
   * removals at once cannot both see another method left and remove the
   * last one.
   */
  async unlinkSignInMethod(
    userId: string,
    identityId: string,
    currentSessionId: string,
  ): Promise<{ signedOutSessions: number }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR UPDATE`;
      const identity = await tx.account.findFirst({
        where: { id: identityId, userId },
        select: { id: true, provider: true, providerAccountId: true },
      });
      if (!identity) throw new NotFoundException("Sign-in method not found");
      const otherWorkingMethods = await tx.account.count({
        where: {
          userId,
          id: { not: identity.id },
          provider: { in: enabledOAuthProviders(this.config) },
        },
      });
      if (otherWorkingMethods === 0) {
        throw new ConflictException(
          "You can't remove your only way to sign in. Link another one first.",
        );
      }
      await tx.account.delete({ where: { id: identity.id } });
      await tx.removedSignInMethod.upsert({
        where: {
          provider_providerAccountId: {
            provider: identity.provider,
            providerAccountId: identity.providerAccountId,
          },
        },
        create: {
          userId,
          provider: identity.provider,
          providerAccountId: identity.providerAccountId,
        },
        update: { userId, removedAt: new Date() },
      });
      const signedOut = await tx.session.updateMany({
        where: { userId, isValid: true, id: { not: currentSessionId } },
        data: { isValid: false },
      });
      return { signedOutSessions: signedOut.count };
    });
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

  /**
   * Email addresses are compared without case: providers differ in how they
   * write them. An exact match wins over one that differs only in case.
   */
  private async findUserByEmail(email: string): Promise<User | null> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "users"
      WHERE lower("email") = lower(${email})
      ORDER BY ("email" = ${email}) DESC
      LIMIT 1
    `;
    const id = rows[0]?.id;
    return id ? this.prisma.user.findUnique({ where: { id } }) : null;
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
      },
    });

    return {
      id: user.id,
      // Null for an account moved off an address it never proved.
      email: isReleasedEmail(user.email) ? null : user.email,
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

/**
 * Whether a provider's statement that it verified an address proves the
 * person owns it. Only Google's is trusted: Discord's `verified` flag has
 * been abused to claim addresses, and LinkedIn's is treated the same way.
 */
function provesEmailOwnership(profile: OAuthUserData): boolean {
  return (
    profile.provider === "google" &&
    profile.emailVerified &&
    profile.email !== null
  );
}
