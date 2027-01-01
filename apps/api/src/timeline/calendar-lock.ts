import type { Tx } from "../audit/record-snapshot";
import { WorldBusy } from "../common/database-conflicts";

/**
 * Keeps writes of one world apart from a change of its calendar, so that no
 * date is placed by a calendar that is being replaced: a change of the calendar
 * or its undo holds the calendar alone, and every other write shares it.
 *
 * Only one session of a world waits in the database, the one that wants the
 * calendar alone next. Every other one that can't have the calendar gets
 * WorldBusy at once and runs again later (see whenWorldIsFree), so a long
 * change of one world doesn't take the connections that other worlds need.
 *
 * It comes before a world's other locks, so that no two changes wait for each
 * other. Locking a record, the world, or its renames shares the calendar first
 * (see record-snapshot.ts), and so does a batch. A change that starts with
 * another lock calls this before it, and one that needs the calendar alone
 * takes it so from the start: one that shares it already could wait for
 * another that does the same.
 */
export async function lockCalendar(
  tx: Tx,
  projectId: string,
  hold: "shared" | "alone",
): Promise<void> {
  const key = calendarKey(projectId);
  const [row] =
    hold === "alone"
      ? await tx.$queryRaw<{ free: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtext(${turnKey(projectId)})) AS free`
      : await tx.$queryRaw<{ free: boolean }[]>`
          SELECT pg_try_advisory_xact_lock_shared(hashtext(${key})) AS free`;
  if (!row?.free) throw new WorldBusy(projectId);
  if (hold === "alone") {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }
}

/**
 * Holds the calendar alone and waits its turn for it. For a restore: writes
 * are refused while it waits, so it can't give way to them.
 */
export async function lockCalendarInTurn(
  tx: Tx,
  projectId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${turnKey(projectId)}))`;
  await lockCalendar(tx, projectId, "alone");
}

export function calendarKey(projectId: string): string {
  return `calendar:${projectId}`;
}

/** Held by the change that holds the calendar alone or waits for it. */
function turnKey(projectId: string): string {
  return `calendar-turn:${projectId}`;
}
