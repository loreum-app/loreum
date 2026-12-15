import { createHash, timingSafeEqual } from "crypto";
import { Injectable } from "@nestjs/common";
import type { Request } from "express";
import { AppConfig } from "../config/app.config";
import { extractBearerToken } from "../common/utils/bearer";
import { type RequestWithTracker, ipTracker } from "../common/utils/tracker";
import { LiveCredentials } from "./live-credentials";

const API_KEY_PREFIX = "lrm_";
const OAUTH_ACCESS_PREFIX = "lrma_";

/**
 * The tracker of a server-side caller on this machine that reads with no
 * visitor behind it. The rate limiter gives it INTERNAL_TIER; see
 * ClientIdentity.
 */
export const INTERNAL_TRACKER = "internal";

/**
 * Who a request counts against for rate limiting and abuse counting.
 *
 * A bearer token gets its own bucket when its hash is in the set of live
 * credentials, so hosted assistants that share an egress IP do not throttle
 * each other. Everything else, including a token that is unknown, malformed,
 * expired, or revoked, counts against the client's IP: a client cannot get a
 * fresh bucket by changing the token it sends, and made-up tokens cost no
 * database query.
 *
 * A request that carries API_INTERNAL_SECRET in the Loreum-Internal-Secret
 * header and names no client (no X-Forwarded-For or CF-Connecting-IP) is
 * INTERNAL_TRACKER: a caller on this machine with no visitor behind it. With
 * a forwarded client the secret changes nothing, and the request counts
 * against that client's address as usual. Without the secret, even from
 * loopback, a request is never internal. The web app reads on behalf of
 * visitors and forwards their address, so it does not send the secret.
 *
 * Only the choice of bucket is decided here; authentication still happens in
 * the route's own guard.
 */
@Injectable()
export class ClientIdentity {
  constructor(
    private readonly credentials: LiveCredentials,
    private readonly config: AppConfig,
  ) {}

  /**
   * The tracker for a request, remembered on it: the rate limiter asks once
   * per limit window, and later readers such as logs ask again.
   */
  async trackerOf(req: Request): Promise<string> {
    const known = (req as RequestWithTracker).clientTracker;
    if (known) return known;
    const tracker = await this.resolve(req);
    (req as RequestWithTracker).clientTracker = tracker;
    return tracker;
  }

  private async resolve(req: Request): Promise<string> {
    if (this.isInternal(req)) return INTERNAL_TRACKER;
    const fallback = ipTracker(req);
    const token = extractBearerToken(req.headers.authorization);
    if (
      !token ||
      !(
        token.startsWith(OAUTH_ACCESS_PREFIX) ||
        token.startsWith(API_KEY_PREFIX)
      )
    ) {
      return fallback;
    }
    const hash = createHash("sha256").update(token).digest("hex");
    return (await this.credentials.has(hash))
      ? `bearer:${hash.slice(0, 32)}`
      : fallback;
  }

  private isInternal(req: Request): boolean {
    const secret = this.config.internalSecret;
    const given = req.headers["loreum-internal-secret"];
    if (!secret || typeof given !== "string") return false;
    if (req.headers["x-forwarded-for"] || req.headers["cf-connecting-ip"]) {
      return false;
    }
    const expected = createHash("sha256").update(secret).digest();
    const actual = createHash("sha256").update(given).digest();
    return timingSafeEqual(expected, actual);
  }
}
