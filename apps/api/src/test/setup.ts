/**
 * Test environment setup.
 *
 * DATABASE_URL and REDIS_URL are set by CI (GitHub Actions service containers).
 * All other vars use test-safe defaults.
 */

import { afterAll, afterEach } from "vitest";
import {
  checkHistoryCoverage,
  closeHistoryCoverage,
  installHistoryCoverage,
  takeHistoryProblems,
} from "./history-coverage";
import {
  installOverlappingQueryGuard,
  takeOverlappingQueries,
} from "./overlapping-query-guard";
import {
  installStripeNetworkGuard,
  takeBlockedStripeRequests,
} from "./stripe-network-guard";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-jwt-secret-at-least-32-characters-long";
process.env.JWT_ACCESS_TTL = "2h";
process.env.TOKEN_ROTATION_MINUTES = "100";
process.env.SESSION_TTL_DAYS = "60";
process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";
process.env.GOOGLE_CALLBACK_URL =
  "http://localhost:3021/v1/auth/google/callback";
process.env.DISCORD_CLIENT_ID = "test-discord-client-id";
process.env.DISCORD_CLIENT_SECRET = "test-discord-client-secret";
process.env.DISCORD_CALLBACK_URL =
  "http://localhost:3021/v1/auth/discord/callback";
process.env.LINKEDIN_CLIENT_ID = "test-linkedin-client-id";
process.env.LINKEDIN_CLIENT_SECRET = "test-linkedin-client-secret";
process.env.LINKEDIN_CALLBACK_URL =
  "http://localhost:3021/v1/auth/linkedin/callback";
process.env.CORS_ORIGIN = "http://localhost:3020";
process.env.API_PORT = "3021";
process.env.PUBLIC_API_URL = "http://localhost:3021";
process.env.WEB_URL = "http://localhost:3020";
process.env.BILLING_ENABLED = "false";
process.env.BILLING_ALLOW_STRIPE_TEST_MODE = "true";
process.env.USER_EMAIL_ENABLED = "true";
process.env.THROTTLE_DISABLED = "true";
process.env.OAUTH_CIMD_ALLOW_INSECURE = "true";
// A developer's .env may hold real SMTP settings for trying sign-ups locally.
// ConfigModule loads .env but never overrides a variable that is already set,
// so blanking these keeps tests from sending real mail to fake addresses.
for (const name of [
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "MAIL_FROM",
  "ALERT_EMAIL_TO",
]) {
  process.env[name] = "";
}

// Fails any test that changes a world in a way its history doesn't hold.
installHistoryCoverage();
afterEach(failOnHistoryProblems);
afterAll(async () => {
  try {
    await failOnHistoryProblems();
  } finally {
    await closeHistoryCoverage();
  }
});

// Fails any test, or a file's afterAll hooks, that sends a query on a
// connection still running another.
installOverlappingQueryGuard();
afterEach(failOnOverlappingQueries);
// Registered before the file's own hooks, so it runs after all of them.
afterAll(failOnOverlappingQueries);

// Fails any test, or a file's hooks, that calls Stripe without a stub. The
// request is never sent.
installStripeNetworkGuard();
afterEach(failOnStripeRequests);
afterAll(failOnStripeRequests);

function failOnStripeRequests(): void {
  const blocked = takeBlockedStripeRequests();
  if (blocked.length > 0) {
    throw new AggregateError(
      blocked,
      blocked.map((error) => error.message).join("\n"),
    );
  }
}

async function failOnHistoryProblems(): Promise<void> {
  await checkHistoryCoverage();
  const problems = takeHistoryProblems();
  if (problems.length > 0) throw new Error(problems.join("\n"));
}

function failOnOverlappingQueries(): void {
  const overlaps = takeOverlappingQueries();
  if (overlaps.length > 0) {
    throw new AggregateError(
      overlaps,
      `${overlaps.length} overlapping ${overlaps.length === 1 ? "query" : "queries"} on one database connection:\n${overlaps.map((error) => error.stack).join("\n\n")}`,
    );
  }
}
