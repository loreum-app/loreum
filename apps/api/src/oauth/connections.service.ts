import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ApiKeyPermission, Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AppConfig } from "../config/app.config";
import { LiveCredentials } from "../throttle/live-credentials";
import {
  ACCESS_TOKEN_PREFIX,
  REFRESH_TOKEN_PREFIX,
  generateSecret,
  hashSecret,
} from "./tokens";
import { McpCredential, McpScope, scopesForPermission } from "./oauth.types";

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  expiresAt: Date;
}

type Tx = Prisma.TransactionClient;

/** How long a connection works before its user has to allow it again. */
const CONNECTION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
/** How long access tokens still work after a refresh replaced them. */
const REPLACED_TOKEN_TTL_MS = 60_000;

/** When a connection ends, however often its tokens are refreshed. */
export function connectionEnd(connection: { createdAt: Date }): Date {
  return new Date(connection.createdAt.getTime() + CONNECTION_MAX_AGE_MS);
}

const earlier = (a: Date, b: Date) => (a < b ? a : b);

/**
 * An McpConnection is a user's grant of one project to one OAuth client.
 * Access tokens and rotating refresh tokens belong to the connection, so
 * revoking it invalidates everything at once, and reuse of a rotated refresh
 * token (theft signal) revokes the whole connection. A connection ends a
 * year after it was allowed (connectionEnd).
 */
@Injectable()
export class ConnectionsService {
  private readonly logger = new Logger(ConnectionsService.name);

  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private liveCredentials: LiveCredentials,
  ) {}

  async create(
    input: {
      clientId: string;
      userId: string;
      projectId: string;
      permissions: ApiKeyPermission;
      resource: string;
    },
    tx: Tx = this.prisma,
  ) {
    return tx.mcpConnection.create({
      data: {
        clientId: input.clientId,
        userId: input.userId,
        projectId: input.projectId,
        permissions: input.permissions,
        resource: input.resource,
        scopes: scopesForPermission(input.permissions),
      },
    });
  }

  /** Mint a fresh access + refresh token pair for a connection. */
  async issueTokens(
    connectionId: string,
    tx: Tx = this.prisma,
  ): Promise<IssuedTokens> {
    const { accessTokenTtlSeconds, refreshTokenTtlSeconds } = this.config.oauth;
    const accessToken = generateSecret(ACCESS_TOKEN_PREFIX);
    const refreshToken = generateSecret(REFRESH_TOKEN_PREFIX);
    const connection = await tx.mcpConnection.findUniqueOrThrow({
      where: { id: connectionId },
      select: { userId: true, createdAt: true },
    });
    const end = connectionEnd(connection);
    const now = Date.now();
    const expiresAt = earlier(
      new Date(now + accessTokenTtlSeconds * 1000),
      end,
    );

    const tokenHash = hashSecret(accessToken);
    await tx.oAuthAccessToken.create({
      data: { tokenHash, connectionId, expiresAt },
    });
    await tx.oAuthRefreshToken.create({
      data: {
        tokenHash: hashSecret(refreshToken),
        connectionId,
        expiresAt: earlier(new Date(now + refreshTokenTtlSeconds * 1000), end),
      },
    });

    // Added before the transaction commits, so the token counts against its
    // user's rate limit from its first request. If the transaction rolls back, the
    // hash matches no token anyone holds.
    await this.liveCredentials.add(tokenHash, expiresAt, connection.userId);

    return {
      accessToken,
      refreshToken,
      expiresIn: Math.floor((expiresAt.getTime() - now) / 1000),
      expiresAt,
    };
  }

  /**
   * Resolve a raw access token to its MCP auth context, or null if unknown,
   * expired, or revoked. Never throws for bad tokens.
   */
  async resolveAccessToken(raw: string): Promise<McpCredential | null> {
    if (!raw.startsWith(ACCESS_TOKEN_PREFIX)) return null;

    const token = await this.prisma.oAuthAccessToken.findUnique({
      where: { tokenHash: hashSecret(raw) },
      include: {
        connection: {
          include: {
            client: { select: { clientId: true, name: true } },
            project: {
              select: {
                id: true,
                slug: true,
                ownerId: true,
                visibility: true,
                owner: { select: { emailVerified: true } },
              },
            },
          },
        },
      },
    });
    if (!token) return null;
    if (token.expiresAt < new Date()) return null;
    const conn = token.connection;
    if (conn.revokedAt || connectionEnd(conn) <= new Date()) return null;

    this.prisma.mcpConnection
      .update({ where: { id: conn.id }, data: { lastUsedAt: new Date() } })
      .catch((err: unknown) =>
        this.logger.warn(`lastUsedAt update failed: ${String(err)}`),
      );

    return {
      kind: "oauth",
      credentialId: conn.id,
      clientId: conn.client.clientId,
      clientName: conn.client.name,
      projectId: conn.project.id,
      projectSlug: conn.project.slug,
      userId: conn.userId,
      projectOwnerId: conn.project.ownerId,
      ownerEmailVerified: conn.project.owner.emailVerified,
      projectVisibility: conn.project.visibility,
      permissions: conn.permissions,
      scopes: conn.scopes as McpScope[],
      resource: conn.resource,
      expiresAt: Math.floor(token.expiresAt.getTime() / 1000),
    };
  }

  /** The world's live connections; with `userId`, only that user's. */
  async listByProject(projectId: string, userId?: string) {
    const rows = await this.prisma.mcpConnection.findMany({
      where: {
        projectId,
        revokedAt: null,
        createdAt: { gt: new Date(Date.now() - CONNECTION_MAX_AGE_MS) },
        userId,
      },
      orderBy: { createdAt: "desc" },
      include: {
        client: {
          select: { clientId: true, name: true, uri: true, logoUri: true },
        },
      },
    });
    return rows.map((c) => ({
      id: c.id,
      client: {
        clientId: c.client.clientId,
        name: c.client.name ?? "Unnamed MCP client",
        uri: c.client.uri,
        logoUri: c.client.logoUri,
      },
      permissions: c.permissions,
      scopes: c.scopes,
      lastUsedAt: c.lastUsedAt,
      createdAt: c.createdAt,
    }));
  }

  async revoke(connectionId: string, tx: Tx = this.prisma): Promise<void> {
    await tx.mcpConnection.updateMany({
      where: { id: connectionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const tokens = await tx.oAuthAccessToken.findMany({
      where: { connectionId },
      select: { tokenHash: true },
    });
    await this.liveCredentials.remove(tokens.map((t) => t.tokenHash));
  }

  /**
   * Ends every connection the user made to the world, and the sign-in codes
   * their apps haven't used yet, as part of ending their membership.
   */
  async revokeAllOf(
    member: { projectId: string; userId: string },
    tx: Tx,
  ): Promise<void> {
    await tx.oAuthAuthorizationCode.deleteMany({
      where: { ...member, consumedAt: null },
    });
    const connections = await tx.mcpConnection.findMany({
      where: { ...member, revokedAt: null },
      select: { id: true },
    });
    for (const { id } of connections) await this.revoke(id, tx);
  }

  /** Revoke from the project settings UI; 404 if the id isn't in this project. */
  async revokeForProject(
    connectionId: string,
    projectId: string,
    userId?: string,
  ): Promise<void> {
    const conn = await this.prisma.mcpConnection.findFirst({
      where: { id: connectionId, projectId, userId },
      select: { id: true },
    });
    if (!conn) throw new NotFoundException("Connection not found");
    await this.revoke(conn.id);
  }

  /** Housekeeping: drop expired access tokens for a connection. */
  async pruneExpiredAccessTokens(connectionId: string, tx: Tx = this.prisma) {
    const expired = { connectionId, expiresAt: { lt: new Date() } };
    const tokens = await tx.oAuthAccessToken.findMany({
      where: expired,
      select: { tokenHash: true },
    });
    await tx.oAuthAccessToken.deleteMany({ where: expired });
    await this.liveCredentials.remove(tokens.map((t) => t.tokenHash));
  }

  /**
   * Ends a connection's access tokens shortly, after a refresh replaced them.
   * Calls the client already sent with them still go through.
   */
  async retireAccessTokens(connectionId: string, tx: Tx = this.prisma) {
    const expiresAt = new Date(Date.now() + REPLACED_TOKEN_TTL_MS);
    const replaced = await tx.oAuthAccessToken.updateManyAndReturn({
      where: { connectionId, expiresAt: { gt: expiresAt } },
      data: { expiresAt },
      select: {
        tokenHash: true,
        connection: { select: { userId: true } },
      },
    });
    for (const { tokenHash, connection } of replaced) {
      await this.liveCredentials.add(tokenHash, expiresAt, connection.userId);
    }
  }
}
