import { createHash } from "node:crypto";

/**
 * Names the calendar a world has now. A request that replaces the calendar
 * sends the version it was made from, because months are known by ids: saved
 * over another author's calendar, its months could take the ids of theirs.
 */
export function calendarVersion(project: {
  timelineMode: string;
  timelineCalendar: unknown;
}): string {
  return createHash("sha256")
    .update(JSON.stringify([project.timelineMode, project.timelineCalendar]))
    .digest("hex")
    .slice(0, 32);
}
