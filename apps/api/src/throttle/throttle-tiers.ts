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
  /** Workspace search: one request for each pause in typing. */
  search: tier(8, 40, 150),
  /** Project export: reads every table of a project. */
  export: tier(2, 5, 10),
  /** World bible: reads up to a few hundred whole records at a time. */
  worldBible: tier(2, 10, 30),
  /** Consistency check: reads every record of a world and works on them. */
  worldCheck: tier(2, 5, 15),
  /**
   * Story check: reads every quest and conversation of a world and works on
   * them for a while. People run it again after each fix.
   */
  storyCheck: tier(1, 5, 20),
  /**
   * What a voice script or translation sheet would hold: reads the texts of
   * every quest and conversation, once for each filter an author picks.
   */
  scriptSheets: tier(3, 15, 60),
  /**
   * OAuth dynamic client registration: open to anyone and writes a row, so
   * it gets less than the default. Hosted clients such as claude.ai register
   * from shared addresses, so it stays high enough for several people
   * connecting at once; the daily prune of unused clients bounds the rows.
   */
  oauthRegister: tier(2, 10, 30),
} as const;
