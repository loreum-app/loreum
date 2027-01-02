/**
 * Compares a Stripe account with what billing needs, and can make what is
 * missing. See "Billing with Stripe" in docs/DEPLOYMENT.md.
 *
 *   pnpm --filter api stripe:setup            lists what is wrong, changes nothing
 *   pnpm --filter api stripe:setup --apply    makes the missing products, prices,
 *                                             webhook endpoint, and portal settings
 *     --webhook-secret-file <path>            new file for the signing secret of a
 *                                             webhook endpoint --apply makes
 *     --live                                  required with a live-mode key
 *
 * Reads the key from STRIPE_SETUP_KEY, or from STRIPE_SECRET_KEY without it,
 * and the other settings from the API's environment. Never prints a key or
 * a secret.
 */
import "dotenv/config";
import { open, rm } from "node:fs/promises";
import { parseArgs } from "node:util";
import { ConfigService } from "@nestjs/config";
import Stripe from "stripe";
import { AppConfig } from "../src/config/app.config";
import { describe, SOLD_PRICES } from "../src/billing/stripe-prices";
import {
  applyStripe,
  checkStripe,
  keyProblems,
  type StripeSetup,
  type WebhookSecretFile,
} from "../src/billing/stripe-setup";
import { STRIPE_API_VERSION } from "../src/billing/stripe-subscription";

const BY_HAND = [
  "Failed payments: cancel the subscription when retries run out.",
  "Disputed payments: cancel the subscription at once, without prorating.",
  "Emails to customers: on for failed payments and for payments to confirm.",
  "Adaptive Pricing: off, so invoices charge the prices the site shows.",
  "STRIPE_SECRET_KEY: write access to what the API changes.",
];

async function main() {
  const { values: options } = parseArgs({
    options: {
      check: { type: "boolean", default: false },
      apply: { type: "boolean", default: false },
      live: { type: "boolean", default: false },
      "webhook-secret-file": { type: "string" },
    },
  });
  if (options.check && options.apply) {
    throw new Error("Use --check or --apply, not both.");
  }

  const apiKey = setting("STRIPE_SECRET_KEY");
  const key = setting("STRIPE_SETUP_KEY") ?? apiKey;
  if (!key) throw new Error("Set STRIPE_SETUP_KEY or STRIPE_SECRET_KEY.");
  const livemode = modeOf(key);
  if (livemode && !options.live) {
    throw new Error("The key is a live one. Add --live to use it.");
  }

  const stripe = client(key);
  const setup: StripeSetup = {
    livemode,
    webhookUrl: webhookUrl(),
    prices: Object.fromEntries(
      SOLD_PRICES.map(({ env }) => [env, setting(env) ?? undefined]),
    ),
    portalConfiguration: setting("STRIPE_PORTAL_CONFIGURATION"),
  };
  console.log(`Stripe ${livemode ? "LIVE" : "test"} mode`);

  if (options.apply) {
    const secretPath = options["webhook-secret-file"];
    const result = await applyStripe(
      stripe,
      setup,
      secretPath ? secretFile(secretPath) : null,
    );
    console.log(
      result.changes.length > 0
        ? `\n${result.changes.join("\n")}`
        : "\nNothing was missing.",
    );
    console.log("\nSettings for the API's environment:");
    for (const [name, value] of Object.entries(result.env)) {
      console.log(`${name}=${value}`);
    }
    if (result.changes.includes("Made the webhook endpoint.")) {
      console.log(
        `STRIPE_WEBHOOK_SECRET is in ${secretPath}. Copy it, then delete the file.`,
      );
    }
    // The rest is checked as if those settings were in use.
    setup.prices = { ...setup.prices, ...result.env };
    setup.portalConfiguration =
      result.env.STRIPE_PORTAL_CONFIGURATION ?? setup.portalConfiguration;
  }

  const problems = [
    ...settingProblems(livemode),
    ...(await checkStripe(stripe, setup)),
    ...(apiKey ? await keyProblems(client(apiKey)) : []),
  ];
  console.log(
    problems.length > 0
      ? `\nTo fix:\n${problems.map((problem) => `- ${problem}`).join("\n")}`
      : "\nNo problems found.",
  );
  console.log(
    `\nStripe doesn't let this script read these, so look at them in the dashboard:\n${BY_HAND.map((item) => `- ${item}`).join("\n")}`,
  );
  if (problems.length > 0) process.exitCode = 1;
}

/** What the API would refuse, or needs, in its own environment. */
function settingProblems(livemode: boolean): string[] {
  const problems: string[] = [];
  const apiKey = setting("STRIPE_SECRET_KEY");
  if (!apiKey) problems.push("STRIPE_SECRET_KEY isn't set.");
  else if (modeOf(apiKey) !== livemode) {
    problems.push("STRIPE_SECRET_KEY and STRIPE_SETUP_KEY are in two modes.");
  }
  if (!setting("STRIPE_WEBHOOK_SECRET")) {
    problems.push("STRIPE_WEBHOOK_SECRET isn't set.");
  }
  // Missing settings are listed one by one; this finds malformed ones and a
  // test key with billing on.
  if (
    problems.length === 0 &&
    SOLD_PRICES.every(({ env, product }) => product === "team" || setting(env))
  ) {
    try {
      void new AppConfig(new ConfigService(process.env)).stripe;
    } catch (error) {
      problems.push(describe(error));
    }
  }
  return problems;
}

function setting(name: string): string | null {
  return process.env[name]?.trim() || null;
}

/** Whether the key is a live one; refuses anything that isn't an API key. */
function modeOf(key: string): boolean {
  const mode = /^(?:sk|rk)_(live|test)_/.exec(key)?.[1];
  if (!mode) {
    throw new Error(
      "The key must start with sk_test_, rk_test_, sk_live_, or rk_live_.",
    );
  }
  return mode === "live";
}

function client(key: string): Stripe {
  return new Stripe(key, {
    apiVersion: STRIPE_API_VERSION,
    maxNetworkRetries: 2,
    timeout: 20_000,
  });
}

function webhookUrl(): string | null {
  const origin = setting("PUBLIC_API_URL");
  return origin?.startsWith("https://")
    ? `${origin.replace(/\/+$/, "")}/v1/billing/webhook`
    : null;
}

/** A new file only its owner can read. An existing file is never replaced. */
function secretFile(path: string): WebhookSecretFile {
  return {
    async open() {
      const file = await open(path, "wx", 0o600);
      await file.close();
    },
    async save(secret) {
      const file = await open(path, "w");
      try {
        await file.writeFile(`${secret}\n`);
      } finally {
        await file.close();
      }
    },
    discard: () => rm(path),
  };
}

main().catch((error: unknown) => {
  // Stripe's own messages can repeat part of the key.
  console.error(
    error instanceof Stripe.errors.StripePermissionError
      ? "The key isn't allowed to do this. --apply needs write access to Products, Prices, Webhook Endpoints, and Customer portal."
      : error instanceof Stripe.errors.StripeError
        ? `Stripe refused: ${describe(error)}.`
        : describe(error),
  );
  process.exit(1);
});
