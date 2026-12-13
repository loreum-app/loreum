import type { WikiOverview } from "@loreum/types";
import { customDateLabel } from "@/lib/timeline-dates";

/**
 * A date as the wiki shows it: in a custom calendar, labeled from its value,
 * so it follows the world's current labels (such as "19 BBY"); otherwise as
 * stored. The same rule as the wiki's timeline page.
 */
export function wikiDateLabel(
  calendar: WikiOverview["calendar"],
  date: string,
  dateValue: number | null,
): string {
  if (calendar.mode !== "custom" || dateValue === null) return date;
  return customDateLabel(dateValue, {
    timelineLabelPrefix: calendar.prefix,
    timelineLabelSuffix: calendar.suffix,
    timelineBeforeZeroPrefix: calendar.beforeZeroPrefix,
    timelineBeforeZeroSuffix: calendar.beforeZeroSuffix,
    timelineZeroSide: calendar.zeroSide,
  });
}
