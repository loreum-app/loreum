import { raw, RequestHandler } from "express";

/** Where Stripe posts webhook events, with the global prefix. */
export const STRIPE_WEBHOOK_PATH = "/v1/billing/webhook";

/**
 * Keeps a Stripe webhook's body as the bytes Stripe sent: its signature
 * covers them exactly, and parsing to JSON and back would change them.
 * Stripe's events are well under the limit. Mount it at STRIPE_WEBHOOK_PATH
 * before the app initializes; Nest's JSON parser then skips the request,
 * whose body is already read. Named for the same reason as mcpJsonBody.
 */
export function stripeWebhookBody(): RequestHandler {
  const parse = raw({ type: () => true, limit: "1mb" });
  return function stripeWebhookBody(req, res, next) {
    parse(req, res, next);
  };
}
