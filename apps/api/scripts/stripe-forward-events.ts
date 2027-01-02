/**
 * Sends a Stripe test account's billing events to the API on this machine,
 * as `stripe listen` does, without the Stripe CLI. Runs until stopped, and
 * sends an event the API didn't accept again. Test mode only.
 *
 *   pnpm --filter api stripe:forward-events            events from now on
 *   pnpm --filter api stripe:forward-events --since 30 also the last 30 minutes
 *
 * Uses the API's STRIPE_SECRET_KEY (with read access to Events),
 * STRIPE_WEBHOOK_SECRET (any whsec_ value of your own), and API_PORT.
 */
import "dotenv/config";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import Stripe from "stripe";
import { describe } from "../src/billing/stripe-prices";
import {
  STRIPE_API_VERSION,
  WEBHOOK_EVENTS,
} from "../src/billing/stripe-subscription";

const POLL_MS = 2_000;

async function main() {
  const { values } = parseArgs({
    options: { since: { type: "string", default: "0" } },
  });
  const minutes = Number(values.since);
  if (!Number.isFinite(minutes) || minutes < 0) {
    throw new Error("--since takes a number of minutes.");
  }
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!/^(sk|rk)_test_/.test(key)) {
    throw new Error("STRIPE_SECRET_KEY must be a test-mode key.");
  }
  if (!secret) throw new Error("Set STRIPE_WEBHOOK_SECRET.");

  const stripe = new Stripe(key, { apiVersion: STRIPE_API_VERSION });
  const url = `http://127.0.0.1:${process.env.API_PORT || "3021"}/v1/billing/webhook`;
  const from = Math.floor(Date.now() / 1_000 - minutes * 60);
  const delivered = new Set<string>();
  console.log(`Sending Stripe test events to ${url}`);

  for (;;) {
    const events: Stripe.Event[] = [];
    for await (const event of stripe.events.list({
      types: [...WEBHOOK_EVENTS],
      created: { gte: from },
      limit: 100,
    })) {
      if (!delivered.has(event.id)) events.push(event);
    }
    // Stripe lists the newest first.
    for (const event of events.reverse()) {
      const payload = JSON.stringify(event);
      const status = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": stripe.webhooks.generateTestHeaderString({
            payload,
            secret,
          }),
        },
        body: payload,
      }).then(
        (response) => response.status,
        () => "no answer",
      );
      if (status === 200) delivered.add(event.id);
      console.log(`${event.type} ${event.id}: ${status}`);
    }
    await sleep(POLL_MS);
  }
}

main().catch((error: unknown) => {
  // Stripe's own messages can repeat part of the key.
  console.error(describe(error));
  process.exit(1);
});
