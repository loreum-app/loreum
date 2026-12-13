import { createHash } from "crypto";
import { Injectable, Logger } from "@nestjs/common";
import type { Request } from "express";
import { extractBearerToken } from "../common/utils/bearer";
import { type RequestWithTracker, ipTracker } from "../common/utils/tracker";
import { PrismaService } from "../prisma/prisma.service";

const API_KEY_PREFIX = "lrm_";
const OAUTH_ACCESS_PREFIX = "lrma_";

const VERIFIED_TTL_MS = 60_000;
const UNVERIFIED_TTL_MS = 30_000;
const MAX_CACHED_TOKENS = 10_000;

/**
 * Failed token lookups one IP may cause per minute. Past it, that IP's bearer
 * tokens are not looked up at all and count against the IP, so a flood of
 * made-up tokens cannot turn into a flood of database queries.
 */
const MAX_UNVERIFIED_LOOKUPS_PER_MINUTE = 20;

/**
 * Who a request counts against for rate limiting and abuse counting.
 *
 * A bearer token gets its own bucket only after it is checked against the API
 * key and OAuth token tables, so hosted assistants that share an egress IP do
 * not throttle each other. Everything else, including a token that is
 * unknown, malformed, expired, or revoked, counts against the client's IP:
 * a client cannot get a fresh bucket by changing the token it sends.
 *
 * Only the choice of bucket is decided here; authentication still happens in
 * the route's own guard. Results are cached for a minute, so a revoked key
 * keeps its own bucket for up to that long.
 */
@Injectable()
export class ClientIdentity {
  private readonly logger = new Logger("Throttle");
  private readonly cache = new Map<
    string,
    { verified: boolean; until: number }
  >();
  private readonly failures = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(private readonly prisma: PrismaService) {}

  /** The tracker for a request, remembered on it for later readers. */
  async trackerOf(req: Request): Promise<string> {
    const tracker = await this.resolve(req);
    (req as RequestWithTracker).clientTracker = tracker;
    return tracker;
  }

  private async resolve(req: Request): Promise<string> {
    const fallback = ipTracker(req);
    const token = extractBearerToken(req.headers.authorization);
    if (!token) return fallback;
    const kind = token.startsWith(OAUTH_ACCESS_PREFIX)
      ? "oauth"
      : token.startsWith(API_KEY_PREFIX)
        ? "api_key"
        : null;
    if (!kind) return fallback;

    const hash = createHash("sha256").update(token).digest("hex");
    const now = Date.now();
    const cached = this.cache.get(hash);
    if (cached && cached.until > now) {
      return cached.verified ? `bearer:${hash.slice(0, 32)}` : fallback;
    }

    if (this.overFailureBudget(fallback, now)) return fallback;

    const verified = await this.isLive(kind, hash);
    this.remember(hash, verified, now);
    if (!verified) this.countFailure(fallback, now);
    return verified ? `bearer:${hash.slice(0, 32)}` : fallback;
  }

  private async isLive(
    kind: "api_key" | "oauth",
    hash: string,
  ): Promise<boolean> {
    const now = new Date();
    try {
      if (kind === "api_key") {
        const key = await this.prisma.apiKey.findUnique({
          where: { keyHash: hash },
          select: { revokedAt: true, expiresAt: true },
        });
        return (
          !!key && !key.revokedAt && !(key.expiresAt && key.expiresAt < now)
        );
      }
      const token = await this.prisma.oAuthAccessToken.findUnique({
        where: { tokenHash: hash },
        select: {
          expiresAt: true,
          connection: { select: { revokedAt: true } },
        },
      });
      return !!token && token.expiresAt >= now && !token.connection.revokedAt;
    } catch (error) {
      // Without an answer the safe bucket is the IP's.
      this.logger.warn(`Could not check a token: ${(error as Error).message}`);
      return false;
    }
  }

  private remember(hash: string, verified: boolean, now: number) {
    if (this.cache.size >= MAX_CACHED_TOKENS) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.delete(hash);
    this.cache.set(hash, {
      verified,
      until: now + (verified ? VERIFIED_TTL_MS : UNVERIFIED_TTL_MS),
    });
  }

  private overFailureBudget(ip: string, now: number): boolean {
    const entry = this.failures.get(ip);
    return (
      !!entry &&
      entry.resetAt > now &&
      entry.count >= MAX_UNVERIFIED_LOOKUPS_PER_MINUTE
    );
  }

  private countFailure(ip: string, now: number) {
    const entry = this.failures.get(ip);
    if (entry && entry.resetAt > now) {
      entry.count += 1;
      return;
    }
    if (this.failures.size >= MAX_CACHED_TOKENS) {
      const oldest = this.failures.keys().next().value;
      if (oldest !== undefined) this.failures.delete(oldest);
    }
    this.failures.set(ip, { count: 1, resetAt: now + 60_000 });
  }
}
