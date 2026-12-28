"use client";

import { parseIsoDate, formatIsoDate } from "@/lib/timeline-dates";
import {
  dateLabel,
  type DateCalendar,
  type WorldDate,
} from "@/lib/world-dates";
import { WorldDateInput } from "./world-date-input";

/** One of an event's dates as its forms hold it; empty text for none. */
export interface EventDateText {
  date: string;
  dateValue: string;
  dateWritten: string;
}

export function eventDateOf(
  text: EventDateText,
  calendar: DateCalendar,
): WorldDate | null {
  const value =
    calendar.mode === "standard"
      ? parseIsoDate(text.date)
      : text.dateValue.trim() === ""
        ? null
        : Number(text.dateValue);
  return value === null || !Number.isFinite(value)
    ? null
    : { value, written: text.dateWritten || null };
}

export function eventDateText(
  date: WorldDate | null,
  calendar: DateCalendar,
): EventDateText {
  if (!date) return { date: "", dateValue: "", dateWritten: "" };
  const standard = calendar.mode === "standard";
  return {
    date: standard ? formatIsoDate(date.value) : dateLabel(date, calendar),
    dateValue: standard ? "" : String(date.value),
    dateWritten: date.written ?? "",
  };
}

/** The date field of an event's form, in a calendar with months. */
export function EventDateInput({
  value,
  calendar,
  onChange,
  ...field
}: {
  id: string;
  value: EventDateText;
  calendar: DateCalendar;
  onChange: (value: EventDateText) => void;
  onUnreadableChange: (unreadable: boolean) => void;
  placeholder?: string;
  /** The year the popup opens at when there is no date yet. */
  openAtYear?: number | null;
}) {
  const { openAtYear, ...rest } = field;
  const openAt =
    openAtYear == null
      ? null
      : calendar.mode === "standard"
        ? parseIsoDate(`${String(openAtYear).padStart(4, "0")}-01-01`)
        : openAtYear;
  return (
    <WorldDateInput
      {...rest}
      openAt={openAt}
      value={eventDateOf(value, calendar)}
      calendar={calendar}
      onChange={(date) => onChange(eventDateText(date, calendar))}
      className="w-full"
    />
  );
}
