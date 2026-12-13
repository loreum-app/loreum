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
const MAX_VERIFIED_TOKENS = 10_000;
// Smaller than the verified cache: a flood of made-up tokens fills this one
// and cannot push verified credentials out of the other.
const MAX_UNVERIFIED_TOKENS = 2_000;

/**
 * Who a request counts against for rate limiting and abuse counting.
 *
 * A bearer token gets its own bucket only after it is checked against the API
 * key and OAuth token tables, so hosted assistants that share an egress IP do
 * not throttle each other. Everything else, including a token that is
 * unknown, malformed, expired, or revoked, counts against the client's IP:
 * a client cannot get a fresh bucket by changing the token it sends.
 *
 * Tokens are checked whatever the IP has sent before, so one client sending
 * made-up tokens does not move the valid credentials behind the same IP (a
 * hosted assistant's egress address, for example) into the IP's bucket. The
 * made-up tokens themselves count against the IP's bucket, which is what
 * throttles them.
 *
 * Only the choice of bucket is decided here; authentication still happens in
 * the route's own guard. Results are cached, so a revoked key keeps its own
 * bucket for up to a minute.
 */
@Injectable()
export class ClientIdentity {
  private readonly logger = new Logger("Throttle");
  private readonly verified = new Map<string, number>();
  private readonly unverified = new Map<string, number>();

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
    const bucket = `bearer:${hash.slice(0, 32)}`;
    const now = Date.now();
    if ((this.verified.get(hash) ?? 0) > now) return bucket;
    if ((this.unverified.get(hash) ?? 0) > now) return fallback;

    if (await this.isLive(kind, hash)) {
      remember(this.verified, hash, now + VERIFIED_TTL_MS, MAX_VERIFIED_TOKENS);
      return bucket;
    }
    remember(
      this.unverified,
      hash,
      now + UNVERIFIED_TTL_MS,
      MAX_UNVERIFIED_TOKENS,
    );
    return fallback;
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
}

function remember(
  cache: Map<string, number>,
  hash: string,
  until: number,
  max: number,
) {
  cache.delete(hash);
  if (cache.size >= max) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(hash, until);
}
