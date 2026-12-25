import type { Tx } from "../audit/record-snapshot";

/**
 * Makes writes of one world wait for a change of its calendar, and that
 * change wait for them, so that no date is placed by a calendar that is being
 * replaced: a change of the calendar or its undo holds the calendar alone, and
 * every other write shares it. Taken before any other lock.
 */
export async function lockCalendar(
  tx: Tx,
  projectId: string,
  hold: "shared" | "alone",
): Promise<void> {
  const key = `calendar:${projectId}`;
  if (hold === "alone") {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  } else {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${key}))`;
  }
}
