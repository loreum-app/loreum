import type { ThrottlerOptions } from "@nestjs/throttler";

const SECOND = 1000;

/** Applies to every route that has no tier of its own. */
export const DEFAULT_THROTTLERS: ThrottlerOptions[] = [
  { name: "short", ttl: SECOND, limit: 10 },
  { name: "medium", ttl: 10 * SECOND, limit: 50 },
  { name: "long", ttl: 60 * SECOND, limit: 200 },
];

function tier(short: number, medium: number, long: number) {
  return {
    short: { limit: short, ttl: SECOND },
    medium: { limit: medium, ttl: 10 * SECOND },
    long: { limit: long, ttl: 60 * SECOND },
  };
}

/**
 * Limits for routes with a different cost or traffic shape than the default.
 * Pass one to `@Throttle()`. Each applies per credential or per IP.
 */
export const THROTTLE_TIERS = {
  /** MCP: one agent turn bursts a handshake, tools/list, and parallel calls. */
  mcp: tier(40, 200, 1_000),
  /** Image bytes: a page can show dozens of images. */
  images: tier(60, 300, 1_200),
  /** Project export: reads every table of a project. */
  export: tier(2, 5, 10),
  /**
   * Metrics scrapes: a scraper asks a few times a minute. Low enough that
   * the bearer token cannot be guessed by trying.
   */
  metrics: tier(2, 10, 30),
} as const;

/**
 * Replaces a route's limits for INTERNAL_TRACKER (see ClientIdentity): a
 * server-side caller on this machine reading with no visitor behind it.
 * Ten times the default, so it does not share a visitor's limit, and finite,
 * so a leaked secret or a runaway caller is still stopped.
 */
export const INTERNAL_TIER: Record<string, { limit: number; ttl: number }> =
  tier(100, 500, 2_000);
