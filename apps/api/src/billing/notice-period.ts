/** Days between a notice that a plan covers less and the change it announces. */
export const NOTICE_DAYS = 30;
/** Days a plan must cover the account before it gets the whole notice again. */
const NEW_NOTICE_AFTER_DAYS = 90;
export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How much of an earlier notice was left when the account's plan covered it
 * again, or null when a new notice starts. An account gets the whole notice
 * again only after its plan covered it for NEW_NOTICE_AFTER_DAYS; otherwise
 * paying for every other month would keep everything a paid plan gives.
 */
export function noticeLeftMs(
  deadline: Date | null,
  endedAt: Date | null,
  now: Date,
): number | null {
  if (!deadline || !endedAt) return null;
  if (now.getTime() - endedAt.getTime() >= NEW_NOTICE_AFTER_DAYS * DAY_MS) {
    return null;
  }
  return Math.max(0, deadline.getTime() - endedAt.getTime());
}

export function longDate(date: Date): string {
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}
