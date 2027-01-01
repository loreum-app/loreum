import type { WikiEra, WikiOverview, WikiTimelineEvent } from "@loreum/types";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { dateLabel, type DateCalendar } from "@/lib/world-dates";

/** A world's calendar as the date helpers take it. */
export function wikiCalendar(calendar: WikiOverview["calendar"]): DateCalendar {
  return chartCalendar(wikiTimelineConfig(calendar));
}

/** The timeline settings that a world's public dates and charts follow. */
export function wikiTimelineConfig(
  calendar: WikiOverview["calendar"],
): TimelineConfig {
  return {
    timelineMode: calendar.mode === "custom" ? "custom" : "standard",
    timelineStart: calendar.start,
    timelineEnd: calendar.end,
    timelineLabelPrefix: calendar.prefix,
    timelineLabelSuffix: calendar.suffix,
    timelineBeforeZeroPrefix: calendar.beforeZeroPrefix,
    timelineBeforeZeroSuffix: calendar.beforeZeroSuffix,
    timelineZeroSide: calendar.zeroSide,
    timelineCalendar: calendar.timelineCalendar,
  };
}

/**
 * A date as the wiki shows it, as exact as it was written. In a custom
 * calendar it follows the world's current months and labels (such as
 * "19 BBY"); a full date of a standard calendar shows as stored.
 */
export function wikiDateLabel(
  calendar: WikiOverview["calendar"],
  date: string,
  dateValue: number | null,
  dateWritten: string | null,
): string {
  if (calendar.mode !== "custom") return dateWritten ?? date;
  if (dateValue === null) return date;
  return dateLabel(
    { value: dateValue, written: dateWritten },
    wikiCalendar(calendar),
  );
}

/** An event's date, or its first and last date. */
export function wikiEventDates(
  calendar: WikiOverview["calendar"],
  event: Pick<
    WikiTimelineEvent,
    | "date"
    | "dateValue"
    | "dateWritten"
    | "endDate"
    | "endDateValue"
    | "endDateWritten"
  >,
): string {
  const start = wikiDateLabel(
    calendar,
    event.date,
    event.dateValue,
    event.dateWritten,
  );
  const end =
    event.endDate === null && event.endDateValue === null
      ? null
      : wikiDateLabel(
          calendar,
          event.endDate ?? "",
          event.endDateValue,
          event.endDateWritten,
        );
  return end && end !== start ? `${start} to ${end}` : start;
}

/** An era's range in a custom calendar; empty in a standard one. */
export function wikiEraRange(
  calendar: WikiOverview["calendar"],
  era: Pick<WikiEra, "startDate" | "startWritten" | "endDate" | "endWritten">,
): string {
  if (calendar.mode !== "custom") return "";
  const dates = wikiCalendar(calendar);
  const start = dateLabel(
    { value: era.startDate, written: era.startWritten },
    dates,
  );
  return era.endDate === null
    ? `From ${start}`
    : `${start} to ${dateLabel({ value: era.endDate, written: era.endWritten }, dates)}`;
}
