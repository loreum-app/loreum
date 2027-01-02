/**
 * How far from zero an era may start or end: years of the real-world calendar,
 * which JavaScript dates can't hold much further, and values of a custom one,
 * which stay exact to a fraction of a day.
 */
export const TIMELINE_LIMIT = {
  standard: 200_000,
  custom: 1_000_000_000_000,
} as const;

export function isWithinTimeline(
  position: number,
  mode: keyof typeof TIMELINE_LIMIT,
): boolean {
  return Math.abs(position) <= TIMELINE_LIMIT[mode];
}
