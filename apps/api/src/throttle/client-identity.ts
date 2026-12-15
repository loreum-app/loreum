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
 * The tracker of the web app's server rendering shared, cached wiki pages.
 * The rate limiter skips it; see ClientIdentity.
 */
export const WEB_SERVER_TRACKER = "web-server";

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
 * The web app's server reads public wiki data that Next caches and shares
 * between visitors, so those reads belong to no visitor. It sends
 * API_INTERNAL_SECRET in the Loreum-Internal-Secret header and names no
 * client, and such a request is WEB_SERVER_TRACKER, which is not limited.
 * When it fetches for one visitor it forwards the visitor's address in
 * X-Forwarded-For instead, and the request counts against that address.
 * A request that forwards any client, or that came through Cloudflare, is
 * never the web server's, even with the secret.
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
    if (this.isWebServer(req)) return WEB_SERVER_TRACKER;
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

  private isWebServer(req: Request): boolean {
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
