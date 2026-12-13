import * as crypto from "crypto";
import type { Request } from "express";
import { extractBearerToken } from "./bearer";

/**
 * Who a request counts against. Bearer-authenticated traffic (MCP clients,
 * API keys) is one bucket per credential; everything else is one bucket per
 * client IP. The credential is stored only as a hash.
 */
export function trackerOf(req: Pick<Request, "headers" | "ip">): string {
  const token = extractBearerToken(req.headers.authorization);
  if (token) {
    return (
      "bearer:" +
      crypto.createHash("sha256").update(token).digest("hex").slice(0, 32)
    );
  }
  return req.ip ?? "unknown";
}

/** A tracker short enough to log and alert on; never reveals a credential. */
export function describeTracker(tracker: string): string {
  return tracker.startsWith("bearer:") ? tracker.slice(0, 15) : tracker;
}
