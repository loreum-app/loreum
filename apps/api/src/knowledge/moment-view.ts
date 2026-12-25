import type { KnowledgeFrom } from "@loreum/types";
import {
  shownWritten,
  startOf,
  storedDateLabel,
  type StatusCalendar,
  type StoredDate,
} from "../timeline/era-calendar";
import type { StoredMoment } from "../world-access/world-knowledge";

/** A date as requests and responses write it: see KnowledgeFrom.date. */
function dateText(
  { date, dateValue }: StoredDate,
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
  { set, event, ...kept }: StoredMoment,
  calendar: StatusCalendar,
): KnowledgeFrom | null {
  if (!set) return null;
  if (event) {
    return {
      eventId: event.id,
      label: event.name,
      date: dateText(startOf(event), calendar),
      dateWritten: shownWritten(startOf(event), calendar),
    };
  }
  if (kept.date === null && kept.dateValue === null) {
    return {
      eventId: null,
      label: LOST_EVENT_LABEL,
      date: null,
      dateWritten: null,
    };
  }
  return {
    eventId: null,
    label: storedDateLabel(kept, calendar) ?? String(kept.dateValue),
    date: dateText(kept, calendar) ?? String(kept.dateValue),
    dateWritten: shownWritten(kept, calendar),
  };
}
