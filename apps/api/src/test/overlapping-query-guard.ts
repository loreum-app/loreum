import pg from "pg";

/**
 * Records every pg query sent on a connection that is still running an
 * earlier one. pg 8 queues such a query and prints a one-time deprecation
 * warning ("Calling client.query() when the client is already executing a
 * query"); pg 9 turns it into an error. The warning fires once per process,
 * so the guard tracks each connection's queries itself and the suite fails
 * on every overlap, not only the first.
 *
 * Only the promise form is tracked, which is the form @prisma/adapter-pg
 * uses. pg.Pool.query uses the callback form on a connection it has to
 * itself, so it can't overlap.
 */
interface GuardState {
  overlaps: Error[];
  runningQueries: WeakMap<pg.Client, number>;
}

// Vitest may evaluate this module again for each test file while pg, loaded
// natively, stays the same. The state is kept on the process so a wrapper
// installed by one evaluation reports to all of them.
const stateKey = Symbol.for("loreum.overlappingQueryGuard");
const processState = globalThis as { [stateKey]?: GuardState };

function guardState(): GuardState | undefined {
  return processState[stateKey];
}

/** Wraps pg.Client's query once per process; later calls do nothing. */
export function installOverlappingQueryGuard(): void {
  if (guardState()) return;
  const { overlaps, runningQueries }: GuardState = (processState[stateKey] = {
    overlaps: [],
    runningQueries: new WeakMap(),
  });
  const send = pg.Client.prototype.query;
  // The guard wraps every overload of query, so it takes and returns the
  // arguments untyped and hands them to pg unchanged.
  pg.Client.prototype.query = function guardedQuery(
    this: pg.Client,
    ...args: unknown[]
  ) {
    const result: unknown = Reflect.apply(send, this, args);
    if (!(result instanceof Promise) || isSubmittable(args[0])) return result;

    const running = runningQueries.get(this) ?? 0;
    if (running > 0) {
      overlaps.push(
        new Error(
          `A query was sent while ${running} other ${running === 1 ? "query was" : "queries were"} running on the same connection: ${describe(args[0])}`,
        ),
      );
    }
    runningQueries.set(this, running + 1);
    const settle = () => {
      runningQueries.set(this, (runningQueries.get(this) ?? 1) - 1);
    };
    result.then(settle, settle);
    return result;
  } as typeof send;
}

/** The overlaps recorded since the last call, which it clears. */
export function takeOverlappingQueries(): Error[] {
  return guardState()?.overlaps.splice(0) ?? [];
}

function isSubmittable(arg: unknown): boolean {
  return (
    typeof arg === "object" &&
    arg !== null &&
    typeof (arg as { submit?: unknown }).submit === "function"
  );
}

function describe(arg: unknown): string {
  const text =
    typeof arg === "string"
      ? arg
      : typeof arg === "object" && arg !== null && "text" in arg
        ? String((arg as { text: unknown }).text)
        : String(arg);
  return text.length > 300 ? `${text.slice(0, 300)}...` : text;
}
