import type { Request } from "express";

export type RequestWithTracker = Request & { clientTracker?: string };

/** The client's address as a tracker. */
export function ipTracker(req: Pick<Request, "ip">): string {
  return req.ip ?? "unknown";
}

/**
 * Who a request counts against, as decided by the rate limiter (see
 * ClientIdentity): a verified credential, or the client's IP. Requests the
 * limiter did not see count against the IP.
 */
export function trackerOf(
  req: Pick<RequestWithTracker, "ip" | "clientTracker">,
): string {
  return req.clientTracker ?? ipTracker(req);
}

/** A tracker short enough to log and alert on; never reveals a credential. */
export function describeTracker(tracker: string): string {
  return tracker.startsWith("bearer:") ? tracker.slice(0, 15) : tracker;
}
