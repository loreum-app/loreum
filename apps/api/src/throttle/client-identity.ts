import { createHash } from "crypto";
import { Injectable } from "@nestjs/common";
import type { Request } from "express";
import { extractBearerToken } from "../common/utils/bearer";
import { type RequestWithTracker, ipTracker } from "../common/utils/tracker";
import { LiveCredentials } from "./live-credentials";

const API_KEY_PREFIX = "lrm_";
const OAUTH_ACCESS_PREFIX = "lrma_";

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
 * Only the choice of bucket is decided here; authentication still happens in
 * the route's own guard.
 */
@Injectable()
export class ClientIdentity {
  constructor(private readonly credentials: LiveCredentials) {}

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
}
