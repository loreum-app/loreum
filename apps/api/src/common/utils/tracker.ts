import type { Request } from "express";
import { clientNetwork } from "../client-ip";

export type RequestWithTracker = Request & { clientTracker?: string };

/** The client's address, or its IPv6 network, as a tracker. */
export function ipTracker(req: Pick<Request, "ip">): string {
  return req.ip ? clientNetwork(req.ip) : "unknown";
}

/**
 * Who a request counts against, as decided by the rate limiter (see
 * ClientIdentity): `user:<id>` for the person whose credential signs the
 * request in, or the client's address. Requests the
 * limiter did not see count against the IP.
 */
export function trackerOf(
  req: Pick<RequestWithTracker, "ip" | "clientTracker">,
): string {
  return req.clientTracker ?? ipTracker(req);
}
