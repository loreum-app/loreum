import type { KnowledgeFrom } from "@loreum/types";
import { dateLabel, type StatusCalendar } from "../entities/entity-statuses";
import type { StoredMoment } from "../world-access/world-knowledge";

/** A date as requests and responses write it: see KnowledgeFrom.date. */
function dateText(
  date: string | null,
  dateValue: number | null,
  calendar: StatusCalendar,
): string | null {
  return calendar.mode === "custom" && dateValue !== null
    ? String(dateValue)
    : date;
}

/** Stands for the name of an event that was deleted without a trace. */
const LOST_EVENT_LABEL = "a deleted event";

/** A stored moment as the API sends it; null when none was set. */
export function momentView(
  { set, event, date, dateValue }: StoredMoment,
  calendar: StatusCalendar,
): KnowledgeFrom | null {
  if (!set) return null;
  if (event) {
    return {
      eventId: event.id,
      label: event.name,
      date: dateText(event.date, event.dateValue, calendar),
    };
  }
  if (date === null && dateValue === null) {
    return { eventId: null, label: LOST_EVENT_LABEL, date: null };
  }
  return {
    eventId: null,
    label: dateLabel(date, dateValue, calendar) ?? String(dateValue),
    date: dateText(date, dateValue, calendar) ?? String(dateValue),
  };
}
