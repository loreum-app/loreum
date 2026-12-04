import { PrismaClientKnownRequestError } from "../../generated/prisma/internal/prismaNamespace";

/** What a client is told when its request lost a race for a lock. */
export const WORLD_BUSY_MESSAGE =
  "Another change to this world is in progress. Try again in a moment.";

// Postgres errors after which the whole request can simply be sent again:
// the transaction rolled back because of other work running at the same time.
const RETRYABLE_SQLSTATES = new Set([
  "40001", // serialization_failure
  "40P01", // deadlock_detected
  "55P03", // lock_not_available (lock_timeout, see PrismaService)
]);

/**
 * Whether a database error means the request collided with concurrent work
 * and was rolled back, so retrying it is safe and likely to succeed.
 */
export function isRetryableConflict(err: unknown): boolean {
  if (!(err instanceof PrismaClientKnownRequestError)) return false;
  // P2034: "Transaction failed due to a write conflict or a deadlock".
  if (err.code === "P2034") return true;
  // The driver adapter reports Postgres's own SQLSTATE here.
  const code = field(
    field(err.meta?.driverAdapterError, "cause"),
    "originalCode",
  );
  return typeof code === "string" && RETRYABLE_SQLSTATES.has(code);
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}
