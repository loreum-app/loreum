import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

/**
 * The Prisma driver adapter every client in the API and its scripts uses: a
 * pg pool of SerializedQueryClient connections.
 */
export function createPgAdapter(config: pg.PoolConfig): PrismaPg {
  return new PrismaPg({ ...config, Client: SerializedQueryClient });
}

/**
 * A pg connection that sends its promise-form queries one at a time, each
 * after the previous one settles.
 *
 * Prisma 7.10 loads an include's relations concurrently, and @prisma/adapter-pg
 * 7.10 sends every query of an interactive transaction straight to the
 * transaction's single connection. pg 8 queues the overlapping queries with a
 * deprecation warning, and pg 9 removes that queue. The adapter's 7.11
 * development builds serialize these queries themselves, but no stable release
 * does yet (7.10.1 is the latest). Once the API runs on a release that does,
 * this class can be removed.
 *
 * The callback and Submittable forms pass straight through. The adapter uses
 * only the promise form, and pg.Pool.query uses the callback form on a
 * connection it holds for that one query.
 */
export class SerializedQueryClient extends pg.Client {}

/**
 * Settles when the last serialized query on a connection settles. It never
 * rejects, so a failed query rejects only its own caller.
 */
const lastQuery = new WeakMap<pg.Client, Promise<void>>();

// pg.Client.query has a dozen overloads. This accepts all of them and
// returns what pg returns for each, so it's typed as pg's own method.
SerializedQueryClient.prototype.query = function serializedQuery(
  this: SerializedQueryClient,
  ...args: unknown[]
): unknown {
  // Looked up on each call so a wrapper installed on pg.Client later, such as
  // the test suite's overlap guard, still sees every query.
  const send = pg.Client.prototype.query;
  if (!isPromiseForm(args)) return Reflect.apply(send, this, args);

  const previous = lastQuery.get(this) ?? Promise.resolve();
  const result: Promise<unknown> = previous.then(() =>
    Reflect.apply(send, this, args),
  );
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  lastQuery.set(this, settled);
  return result;
} as typeof pg.Client.prototype.query;

/** True when pg will answer the call with a promise. */
function isPromiseForm(args: unknown[]): boolean {
  const [first] = args;
  if (args.some((arg) => typeof arg === "function")) return false;
  if (typeof first === "object" && first !== null) {
    const config = first as { submit?: unknown; callback?: unknown };
    if (typeof config.submit === "function") return false;
    if (typeof config.callback === "function") return false;
  }
  return true;
}
