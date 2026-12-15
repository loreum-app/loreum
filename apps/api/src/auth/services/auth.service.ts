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
import { isOAuthProvider } from "../oauth/providers";
import { generateUniqueUsername } from "../../common/utils/slug";

/**
 * How long after a rotation the token it replaced still works, in seconds:
 * enough for requests that were in flight in other tabs.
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
   * Signs in with a provider account. A linked account signs in its user. An
   * unlinked one is matched by email only when the provider has verified the
   * email: it then joins the account with that email, or creates a new
   * account. Otherwise the sign-in is refused, so an unverified address can
   * neither take over an account nor claim the address for a new one that
   * its real owner would later be signed in to. A provider account its user
   * removed is refused too, so removing a compromised account locks it out.
   */
  async handleOAuthLogin(
    profile: OAuthUserData,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<OAuthLoginResult> {
    const user = await this.resolveSignInUser(profile);
    if (typeof user === "string") return { kind: "refused", reason: user };

    const session = await this.createSession(user.id, ipAddress, userAgent);
    const token = this.generateJwt({
      sub: user.id,
      email: user.email,
      roles: user.roles,
      sessionId: session.id,
      tokenFamily: session.tokenFamily,
    });
    // The new token is the session's newest: a reused session's earlier
    // tokens now count as superseded (see validateAndRefreshToken).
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

    const existing = await this.findUserByEmail(profile.email);
    if (existing) {
      const other = await this.prisma.account.findFirst({
        where: { userId: existing.id, provider: profile.provider },
        select: { id: true },
      });
      if (other) return "provider_already_linked";
      await this.prisma.account.upsert({
        where: {
          provider_providerAccountId: {
            provider: profile.provider,
            providerAccountId: profile.providerId,
          },
        },
        create: {
          userId: existing.id,
          provider: profile.provider,
          providerAccountId: profile.providerId,
        },
        update: {},
      });
      this.logger.log(
        `Linked ${profile.provider} to ${existing.username} by verified email`,
      );
      return existing;
    }

    const username = await generateUniqueUsername(
      this.prisma,
      profile.name || profile.email.split("@")[0] || "user",
    );
    try {
      const user = await this.prisma.user.create({
        data: {
          email: profile.email,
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
      this.logger.log(
        `New user created: ${user.username} via ${profile.provider}`,
      );
      return user;
    } catch (error) {
      // Two first sign-ins with the same provider account at once (a double
      // click): the loser finds the account the winner just created.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const created = await this.findIdentity(profile);
        if (created) return created.user;
      }
      throw error;
    }
  }

  /**
   * Links a provider account to a signed-in user, whatever its email: the
   * user proved control of both by signing in to each. This is the only way
   * a removed provider account comes back, and it clears the removal.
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
    try {
      await this.prisma.$transaction([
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
      ]);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const winner = await this.findIdentity(profile);
        return winner?.userId === userId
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
   * recorded as removed, so it no longer signs in by email, and every other
   * session of the user is signed out. Sessions are not tied to the provider
   * account that started them, and someone removing a method may be locking
   * out whoever holds it, so all of them go except the one making the
   * request. Returns how many sessions were signed out.
   *
   * The user's row is locked first so two removals at once cannot both see
   * another method left and remove the last one.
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
      const remaining = await tx.account.count({ where: { userId } });
      if (remaining <= 1) {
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

  async createSession(userId: string, ipAddress?: string, userAgent?: string) {
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + this.config.session.ttlDays);

    // Reuse existing session from same client if possible
    if (ipAddress && userAgent) {
      const existing = await this.prisma.session.findFirst({
        where: {
          userId,
          ipAddress,
          userAgent,
          isValid: true,
          expiresAt: { gt: new Date() },
        },
      });

      if (existing) {
        return this.prisma.session.update({
          where: { id: existing.id },
          data: { lastActiveAt: new Date(), expiresAt },
        });
      }
    }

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

    // Reuse detection. session.lastTokenIat is when the session's newest
    // token was issued. An older token is accepted only for a short grace
    // period after that, for requests that were already in flight when
    // another tab's request rotated the token. Later, it means a copy of the
    // cookie outlived the rotation, so the session is ended for everyone.
    const nowSeconds = Math.floor(Date.now() / 1000);
    const superseded =
      session.lastTokenIat !== null &&
      payload.iat !== undefined &&
      payload.iat < session.lastTokenIat;
    if (
      superseded &&
      nowSeconds - session.lastTokenIat! > TOKEN_REUSE_GRACE_SECONDS
    ) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { isValid: false },
      });
      this.logger.warn(
        `Session ${session.id} ended: a superseded token was used`,
      );
      throw new UnauthorizedException("Session invalidated due to token reuse");
    }

    // Rotate an aged token, unless it is a superseded one in its grace
    // period: the browser already has the newer cookie.
    const tokenAgeMinutes = payload.iat ? (nowSeconds - payload.iat) / 60 : 0;

    let newToken: string | undefined;
    let newIat: number | undefined;

    if (!superseded && tokenAgeMinutes > this.config.jwt.rotationMinutes) {
      newToken = this.generateJwt({
        sub: session.user.id,
        email: session.user.email,
        roles: session.user.roles,
        sessionId: session.id,
        tokenFamily: session.tokenFamily,
      });
      newIat = this.issuedAt(newToken);
    }

    // Rolling session expiry + update last active
    const newExpiry = new Date();
    newExpiry.setDate(newExpiry.getDate() + this.config.session.ttlDays);

    await Promise.all([
      this.prisma.session.update({
        where: { id: session.id },
        data: {
          lastActiveAt: new Date(),
          // Only ever moves forward; a session from before reuse detection
          // starts tracking with the token it presents.
          lastTokenIat:
            newIat ?? Math.max(session.lastTokenIat ?? 0, payload.iat ?? 0),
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
      email: user.email,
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

  private issuedAt(token: string): number {
    const { iat } = this.jwtService.decode<JwtPayload>(token);
    if (iat === undefined) throw new Error("Signed token has no iat");
    return iat;
  }
}
