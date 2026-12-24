import https from "node:https";
import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { takeBlockedStripeRequests } from "./stripe-network-guard";

describe("Stripe network guard", () => {
  it("blocks and records a Stripe call that no test stubbed", async () => {
    const stripe = new Stripe("sk_test_guard", { maxNetworkRetries: 0 });

    await expect(stripe.subscriptions.retrieve("sub_1")).rejects.toThrow();

    expect(takeBlockedStripeRequests().map((error) => error.message)).toEqual([
      "A test sent GET /v1/subscriptions/sub_1 to api.stripe.com. Stub the Stripe call.",
    ]);
  });

  it("blocks a request made with a URL", () => {
    expect(() => https.request("https://files.stripe.com/v1/files")).toThrow(
      "A test sent GET /v1/files to files.stripe.com. Stub the Stripe call.",
    );
    expect(takeBlockedStripeRequests()).toHaveLength(1);
  });

  it("lets requests to other hosts through", async () => {
    const failure = await new Promise<NodeJS.ErrnoException>((resolve) => {
      https.request("https://127.0.0.1:1/").on("error", resolve).end();
    });

    expect(failure.code).toBe("ECONNREFUSED");
    expect(takeBlockedStripeRequests()).toEqual([]);
  });
});
