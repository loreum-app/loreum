import { AsyncLocalStorage } from "async_hooks";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

/**
 * Tells the database that this connection's writer keeps story_fact_uses
 * itself. Triggers write them for every other connection, which is the
 * previous release (migration 20270302000000_story_facts). Goes away with
 * those triggers.
 */
const WRITES_STORY_FACTS = "-c loreum.story_facts=on";

/**
 * Tells the database that this connection's writer can undo changes to voice
 * scripts and translations. A trigger refuses it to every other connection,
 * which is the previous release (migration 20270401000000_script_sheets). Goes
 * away with that trigger.
 */
const KNOWS_SCRIPT_TRACKS = "-c loreum.script_tracks=on";

const poolConfig = (config: pg.PoolConfig): pg.PoolConfig => ({
  ...config,
  options: [config.options, WRITES_STORY_FACTS, KNOWS_SCRIPT_TRACKS]
    .filter(Boolean)
    .join(" "),
  Client: SerializedQueryClient,
});

/**
 * The Prisma driver adapter every client in the API and its scripts uses: a
 * pg pool of SerializedQueryClient connections.
 */
export function createPgAdapter(config: pg.PoolConfig): PrismaPg {
  return new PrismaPg(poolConfig(config));
}

/**
 * A pg pool of SerializedQueryClient connections, for a caller that passes
 * it to PrismaPg itself to read its counts. The caller ends it.
 */
export function createPgPool(config: pg.PoolConfig): pg.Pool {
  return new pg.Pool(poolConfig(config));
}

/**
 * A pg connection that sends its queries one at a time, in the order they
 * were made, each after the previous one finishes.
 *
 * Prisma 7.10 loads an include's relations concurrently, and @prisma/adapter-pg
 * 7.10 sends every query of an interactive transaction straight to the
 * transaction's single connection. pg 8 queues the overlapping queries with a
 * deprecation warning, and pg 9 removes that queue. The adapter's 7.11
 * development builds serialize these queries themselves, but no stable release
 * does yet (7.10.1 is the latest). Once the API runs on a release that does,
 * this class can be removed.
 *
 * Every form of query goes through the same queue: promise, callback, and
 * Submittable. A query made while the connection is idle goes to pg at once,
 * exactly as on a plain pg.Client. A query that has to wait is sent when the
 * one before it finishes; if it then fails, its error's stack ends with the
 * stack of the query() call, which the wait would otherwise lose.
 */
export class SerializedQueryClient extends pg.Client {}

interface ConnectionQueue {
  busy: boolean;
  /** Sends a waiting query; run in the order the queries were made. */
  waiting: Array<() => void>;
}

/** Adds a query that is sent later, in the async context that made it. */
function wait(queue: ConnectionQueue, send: () => void): void {
  queue.waiting.push(AsyncLocalStorage.bind(send));
}

const queues = new WeakMap<pg.Client, ConnectionQueue>();

type Callback = (error: Error | null, result?: unknown) => void;

interface SubmittableHandlers {
  handleReadyForQuery?: (...args: unknown[]) => unknown;
  handleError?: (error: unknown, ...rest: unknown[]) => unknown;
}

// pg.Client.query has a dozen overloads. This accepts all of them and
// returns what pg returns for each, so it's typed as pg's own method.
SerializedQueryClient.prototype.query = function serializedQuery(
  this: SerializedQueryClient,
  ...args: unknown[]
): unknown {
  // Looked up on each call so a wrapper installed on pg.Client later, such as
  // the test suite's overlap guard, still sees every query.
  const send = pg.Client.prototype.query;
  let queue = queues.get(this);
  if (!queue) {
    queue = { busy: false, waiting: [] };
    queues.set(this, queue);
  }
  const callSite = queue.busy ? new Error("Query made") : undefined;
  const finish = releaseOnce(queue);
  const sendWith = (sendArgs: unknown[]): unknown =>
    Reflect.apply(send, this, sendArgs);
  const [first] = args;

  if (isSubmittable(first)) {
    const handlers = first as SubmittableHandlers;
    const { handleReadyForQuery, handleError } = handlers;
    // pg calls exactly one of these when the query is over. They're wrapped
    // on the caller's object only until then.
    const restore = () => {
      handlers.handleReadyForQuery = handleReadyForQuery;
      handlers.handleError = handleError;
      finish();
    };
    handlers.handleReadyForQuery = (...rest) => {
      restore();
      return handleReadyForQuery?.apply(first, rest);
    };
    handlers.handleError = (error, ...rest) => {
      restore();
      return handleError?.apply(first, [
        withCallSite(error, callSite),
        ...rest,
      ]);
    };
    dispatch(
      queue,
      () => sendWith(args),
      restore,
      (error) => handlers.handleError?.(error),
    );
    return first;
  }

  const callbackArgs = withFinishingCallbacks(args, finish, callSite);
  if (callbackArgs) {
    dispatch(
      queue,
      () => sendWith(callbackArgs.args),
      finish,
      callbackArgs.fail,
    );
    return undefined;
  }

  if (!queue.busy) {
    queue.busy = true;
    let sent: Promise<unknown>;
    try {
      sent = sendWith(args) as Promise<unknown>;
    } catch (error) {
      finish();
      throw error;
    }
    sent.then(finish, finish);
    return sent;
  }
  return new Promise((resolve, reject) => {
    wait(queue, () => {
      let sent: Promise<unknown>;
      try {
        sent = sendWith(args) as Promise<unknown>;
      } catch (error) {
        sent = Promise.reject(error);
      }
      sent.then(finish, finish);
      sent.then(resolve, (error: unknown) =>
        reject(withCallSite(error, callSite)),
      );
    });
  });
} as typeof pg.Client.prototype.query;

/**
 * Sends a callback or Submittable query now if the connection is idle, or
 * queues it behind the queries ahead. If sending throws, a query sent now
 * runs `release` and rethrows to its caller, and a queued one reports the
 * error through `reportQueued`, which also releases it.
 */
function dispatch(
  queue: ConnectionQueue,
  sendNow: () => unknown,
  release: () => void,
  reportQueued: (error: unknown) => void,
): void {
  if (queue.busy) {
    wait(queue, () => {
      try {
        sendNow();
      } catch (error) {
        reportQueued(error);
      }
    });
    return;
  }
  queue.busy = true;
  try {
    sendNow();
  } catch (error) {
    release();
    throw error;
  }
}

/**
 * A function that marks the current query finished, once, and sends the next
 * waiting query. The next query is sent from a microtask so pg finishes
 * handling the message that ended this one first.
 */
function releaseOnce(queue: ConnectionQueue): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    queueMicrotask(() => {
      const next = queue.waiting.shift();
      if (next) next();
      else queue.busy = false;
    });
  };
}

/**
 * The arguments with every callback pg could call wrapped so the query is
 * marked finished first, or undefined when the call has no callback. `fail`
 * reports an error thrown while sending to those callbacks.
 */
function withFinishingCallbacks(
  args: unknown[],
  finish: () => void,
  callSite: Error | undefined,
): { args: unknown[]; fail: (error: unknown) => void } | undefined {
  const callbacks: Callback[] = [];
  const wrap = (callback: Callback): Callback => {
    callbacks.push(callback);
    return (error, result) => {
      finish();
      callback(error && withCallSite(error, callSite), result);
    };
  };
  const [first, ...rest] = args;
  let config = first;
  if (
    typeof first === "object" &&
    first !== null &&
    typeof (first as { callback?: unknown }).callback === "function"
  ) {
    // A copy, so the caller's config object isn't changed.
    const withCallback = first as { callback: Callback };
    config = { ...withCallback, callback: wrap(withCallback.callback) };
  }
  const wrapped = [
    config,
    ...rest.map((arg) =>
      typeof arg === "function" ? wrap(arg as Callback) : arg,
    ),
  ];
  if (callbacks.length === 0) return undefined;
  // pg calls the last one wrapped: a callback argument over config.callback.
  const callback = callbacks.at(-1)!;
  return {
    args: wrapped,
    fail: (error) => {
      finish();
      callback(withCallSite(error, callSite) as Error);
    },
  };
}

function isSubmittable(arg: unknown): boolean {
  return (
    typeof arg === "object" &&
    arg !== null &&
    typeof (arg as { submit?: unknown }).submit === "function"
  );
}

/**
 * The error with the stack of the query() call appended to its own stack. Its
 * other fields, such as pg's code and detail, are unchanged.
 */
function withCallSite<T>(error: T, callSite: Error | undefined): T {
  if (!callSite || !(error instanceof Error) || !callSite.stack) return error;
  const frames = callSite.stack.split("\n").slice(1).join("\n");
  error.stack = `${error.stack ?? String(error)}\n    --- queued by query() ---\n${frames}`;
  return error;
}
