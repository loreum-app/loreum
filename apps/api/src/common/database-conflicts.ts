import { ConflictException } from "@nestjs/common";
import { PrismaClientKnownRequestError } from "../../generated/prisma/internal/prismaNamespace";

/** What a client is told when its request lost a race for a lock. */
export const WORLD_BUSY_MESSAGE =
  "Another change to this world is in progress. Try again in a moment.";

/**
 * A change found its world held by a larger one after it had already written
 * rows. Waiting while it holds them could deadlock, so it is rolled back and
 * the ledger runs it again, waiting for the world first.
 */
export class WorldLockBusy extends ConflictException {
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
 * Whether a whole transaction should simply run again: Postgres rolled it
 * back for a deadlock or a serialization failure. A lock timeout is not one:
 * lock_timeout exists to cap a wait, so running the transaction again would
 * multiply it; the client is told to try again instead (see
 * isRetryableConflict).
 */
export function shouldRerunTransaction(err: unknown): boolean {
  if (!(err instanceof PrismaClientKnownRequestError)) return false;
  // P2034: "Transaction failed due to a write conflict or a deadlock".
  if (err.code === "P2034") return true;
  const code = originalSqlState(err);
  return code === "40P01" || code === "40001";
}

/**
 * Whether a database error means the request collided with concurrent work
 * and was rolled back, so retrying it is safe and likely to succeed.
 */
export function isRetryableConflict(err: unknown): boolean {
  if (err instanceof WorldLockBusy) return true;
  if (!(err instanceof PrismaClientKnownRequestError)) return false;
  // P2034: "Transaction failed due to a write conflict or a deadlock".
  if (err.code === "P2034") return true;
  const code = originalSqlState(err);
  return code !== null && RETRYABLE_SQLSTATES.has(code);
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
