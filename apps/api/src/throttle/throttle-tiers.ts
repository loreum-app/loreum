import type { ExecutionContext } from "@nestjs/common";
import type { ThrottlerOptions } from "@nestjs/throttler";
import type { Request } from "express";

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
 * Pass one to `@Throttle()`. Each applies per person, for requests
 * their credentials sign in, or per IP.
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
  /**
   * Consistency check: reads every record of a world and works on them, once
   * at a time for each world. Every visit to a world's Dashboard asks for one
   * too, and going on to the Consistency page must not be refused.
   */
  worldCheck: tier(4, 10, 30),
  /**
   * Preview of a calendar: places every date of a world again and rolls it
   * back, each time an author saves in the calendar editor.
   */
  calendarPreview: tier(1, 5, 20),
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
  /** Names without a link in a few records' texts: reads a world's names. */
  unlinkedNames: tier(4, 20, 60),
  /** Names without a link in every text of a world. */
  unlinkedNamesOfWorld: tier(2, 8, 20),
  /** Previewing a restore of a world, or making it: a job reads its history. */
  worldRestore: tier(1, 3, 10),
  /** Uploading files to import: up to 50 MB, and a job that reads them. */
  importUpload: tier(1, 3, 10),
  /**
   * Checkout, the billing portal, and changes to a plan: each calls Stripe
   * several times, most while they hold a database connection.
   */
  billing: tier(2, 5, 15),
  /** Asking what a plan change costs: each asks Stripe, without a lock. */
  billingPreview: tier(2, 10, 40),
  /** Asking what became of a checkout, again every few seconds. */
  checkoutConfirm: tier(2, 10, 40),
  /**
   * OAuth dynamic client registration: open to anyone and writes a row, so
   * it gets less than the default. Hosted clients such as claude.ai register
   * from shared addresses, so it stays high enough for several people
   * connecting at once; the daily prune of unused clients bounds the rows.
   */
  oauthRegister: tier(2, 10, 30),
  /**
   * Authorizing a client named by the URL of its metadata document: the API
   * may fetch the document, and stores a row for it.
   */
  oauthClientDocument: tier(2, 10, 30),
  /** The default limits, for a route that only sometimes needs less. */
  standard: tier(10, 50, 200),
} as const;

type Tier = ReturnType<typeof tier>;

/**
 * A tier for a route whose cost depends on what is asked. The requests of a
 * route are counted together, whichever limit each of them has.
 */
export function tierByRequest(choose: (request: Request) => Tier) {
  const limit = (name: keyof Tier) => (context: ExecutionContext) =>
    choose(context.switchToHttp().getRequest<Request>())[name].limit;
  return {
    short: { limit: limit("short"), ttl: SECOND },
    medium: { limit: limit("medium"), ttl: 10 * SECOND },
    long: { limit: limit("long"), ttl: 60 * SECOND },
  };
}
