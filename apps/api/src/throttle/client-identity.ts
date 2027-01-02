import { createHash } from "crypto";
import { type ExecutionContext, Injectable, type Type } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import type { Request } from "express";
import { type RequestWithTracker, ipTracker } from "../common/utils/tracker";
import { LiveCredentials } from "./live-credentials";

/**
 * A guard that accepts bearer credentials. `credentialOf` gives the API key
 * or access token the guard would sign a request in with, or null when it
 * would use something else, such as a session cookie.
 */
export interface CredentialGuard {
  credentialOf(req: Request): string | null;
}

/**
 * Who a request counts against for rate limiting and abuse counting.
 *
 * A request that a bearer credential signs in counts against the person the
 * credential acts as, so hosted assistants that share an egress IP do not
 * throttle each other, and one person's keys and connections share one
 * allowance. Everything else counts against the client's IP: a request its
 * session signs in, a credential on a route that doesn't take it, and a token
 * that is unknown, malformed, expired, or revoked. A client cannot get a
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
   * The tracker for a request to the route in `context`, remembered on the
   * request: the rate limiter asks once per limit window, and later readers
   * such as logs ask again.
   */
  async trackerOf(req: Request, context: ExecutionContext): Promise<string> {
    const known = (req as RequestWithTracker).clientTracker;
    if (known) return known;
    const tracker = await this.resolve(req, context);
    (req as RequestWithTracker).clientTracker = tracker;
    return tracker;
  }

  private async resolve(
    req: Request,
    context: ExecutionContext,
  ): Promise<string> {
    const credential = credentialGuardOf(context)?.credentialOf(req);
    if (!credential) return ipTracker(req);
    const hash = createHash("sha256").update(credential).digest("hex");
    const userId = await this.credentials.userOf(hash);
    return userId ? `user:${userId}` : ipTracker(req);
  }
}

/** The guard on a route that accepts bearer credentials, if it has one. */
function credentialGuardOf(context: ExecutionContext): CredentialGuard | null {
  const guards = [context.getHandler(), context.getClass()].flatMap(
    (target) =>
      (Reflect.getMetadata(GUARDS_METADATA, target) ?? []) as (Type &
        Partial<CredentialGuard>)[],
  );
  return (
    (guards.find((guard) => typeof guard.credentialOf === "function") as
      CredentialGuard | undefined) ?? null
  );
}
