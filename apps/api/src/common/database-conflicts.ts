import { setTimeout as sleep } from "node:timers/promises";
import { ConflictException } from "@nestjs/common";
import { PrismaClientKnownRequestError } from "../../generated/prisma/internal/prismaNamespace";

/** What a client is told when its request lost a race for a lock. */
export const WORLD_BUSY_MESSAGE =
  "Another change to this world is in progress. Try again in a moment.";

/**
 * Thrown when a transaction needs a lock that a change to the whole world, or
 * another rename in it, holds. whenWorldIsFree runs the transaction again.
 */
export class WorldBusy extends Error {
  constructor(readonly projectId: string) {
    super(WORLD_BUSY_MESSAGE);
  }
}

// Postgres errors after which the whole request can simply be sent again:
// the transaction rolled back because of other work running at the same time.
const RETRYABLE_SQLSTATES = new Set([
  "40001", // serialization_failure
  "40P01", // deadlock_detected
  "55P03", // lock_not_available (lock_timeout, see PrismaService)
]);

/**
 * Thrown by a transaction that found, once it had its locks, that someone else
 * changed what it chose them by. It runs again, and only when that happens
 * every time does the client get this message.
 */
export class ChangedMeanwhile extends ConflictException {}

/**
 * Whether a whole transaction should simply run again: Postgres rolled it
 * back for a deadlock or a serialization failure, or it asked to. A lock timeout is not one:
 * lock_timeout exists to cap a wait, so running the transaction again would
 * multiply it; the client is told to try again instead (see
 * isRetryableConflict).
 */
export function shouldRerunTransaction(err: unknown): boolean {
  if (err instanceof ChangedMeanwhile) return true;
  if (!(err instanceof PrismaClientKnownRequestError)) return false;
  // P2034: "Transaction failed due to a write conflict or a deadlock".
  if (err.code === "P2034") return true;
  const code = originalSqlState(err);
  return code === "40P01" || code === "40001";
}

/**
 * Whether an error means the request collided with concurrent work
 * and was rolled back, so retrying it is safe and likely to succeed.
 */
export function isRetryableConflict(err: unknown): boolean {
  if (err instanceof WorldBusy) return true;
  if (!(err instanceof PrismaClientKnownRequestError)) return false;
  // P2034: "Transaction failed due to a write conflict or a deadlock".
  if (err.code === "P2034") return true;
  const code = originalSqlState(err);
  return code !== null && RETRYABLE_SQLSTATES.has(code);
}

// The longest pause between attempts at a busy world.
const BUSY_RETRY_MAX_MS = 1_000;

/**
 * Runs a transaction, and runs it again after a pause each time it finds the
 * world busy, for up to `waitMs`; then it throws the WorldBusy. A transaction
 * that waits inside the database holds one of the pool's few connections, so a
 * long change to one world would hold up requests to all the others.
 */
export async function whenWorldIsFree<T>(
  run: () => Promise<T>,
  waitMs: number,
): Promise<T> {
  const deadline = Date.now() + waitMs;
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      const left = deadline - Date.now();
      if (!(err instanceof WorldBusy) || left <= 0) throw err;
      // Exponential with jitter, so writes that wait together spread out.
      const pause = Math.min(BUSY_RETRY_MAX_MS, 50 * 2 ** attempt);
      await sleep(Math.min(left, pause * (0.5 + Math.random() / 2)));
    }
  }
}

/**
 * Whether a transaction was rolled back because it took longer than it may.
 * Running it again would take as long.
 */
export function isTransactionTimeout(err: unknown): boolean {
  if (!(err instanceof PrismaClientKnownRequestError)) return false;
  // 57014: canceled by statement_timeout.
  if (originalSqlState(err) === "57014") return true;
  // P2028 is also given when no connection was free to start one.
  return err.code === "P2028" && !err.message.includes("Unable to start");
}

/** Whether a transaction gave up waiting for a lock that others hold. */
export function isLockTimeout(err: unknown): boolean {
  return err instanceof WorldBusy || originalSqlState(err) === "55P03";
}

/** What a client is told when its text has a character Postgres can't store. */
export const UNSTORABLE_TEXT_MESSAGE =
  "A text has a character that can't be saved (U+0000).";

/** Whether Postgres refused a text for a null character, which it can't store. */
export function isUnstorableText(err: unknown): boolean {
  const code = originalSqlState(err);
  // 22021 is for text, and 22P05 for a text inside JSON.
  return code === "22021" || code === "22P05";
}

/** Postgres's own SQLSTATE for a failed query, or null for another error. */
export function originalSqlState(err: unknown): string | null {
  if (!(err instanceof PrismaClientKnownRequestError)) return null;
  // The driver adapter reports it here.
  const code = field(
    field(err.meta?.driverAdapterError, "cause"),
    "originalCode",
  );
  return typeof code === "string" ? code : null;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}
