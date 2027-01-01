"use client";

import { useEffect, useState } from "react";
import type {
  EntityNameBound,
  EntityNameBoundInput,
  RelationshipBound,
  TimelineEvent,
} from "@loreum/types";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { api, ApiError } from "@/lib/api";
import {
  chartCalendar,
  hasBeforeZeroLabels,
  zeroSideLabel,
  type ChartCalendar,
} from "@/lib/timeline-chart/calendar";
import {
  formatIsoDate,
  parseIsoDate,
  type TimelineConfig,
  type TimelineMode,
} from "@/lib/timeline-dates";
import { dateLabel, monthsOf, type WorldDate } from "@/lib/world-dates";
import {
  CalendarDateField,
  dateDraftOf,
  draftDate,
  unreadableDateMessage,
  type DateDraft,
} from "@/components/calendar-date-field";
import { EventPicker } from "./event-picker";

/*
 * One end of a period, as other names and relationships edit it: open, a
 * timeline event, or a date in the world's calendar.
 */

/** One end of a period as the form holds it. */
export type BoundDraft =
  | { kind: "open" }
  | { kind: "event"; eventId: string }
  | {
      kind: "date";
      date: string;
      dateValue: string;
      /**
       * What the author wrote, when it is less exact than a day or in the
       * world's own months. Null once a full ISO date replaces one, so that
       * the request says the date is now exact.
       */
      written?: string | null;
      /** Set while the typed text isn't a date; the form can't be saved. */
      problem?: string;
    };

export const OPEN: BoundDraft = { kind: "open" };

const BOUND_KINDS = { open: "Open", event: "Event", date: "Date" } as const;

/**
 * A stored bound as the form holds it. A relationship end whose event was
 * deleted has no event id and keeps its date, so it opens as a date.
 */
export function boundDraft(
  bound: EntityNameBound | RelationshipBound | null,
): BoundDraft {
  if (!bound) return OPEN;
  if (bound.eventId) return { kind: "event", eventId: bound.eventId };
  return {
    kind: "date",
    date: bound.date ?? "",
    dateValue: bound.dateValue !== null ? String(bound.dateValue) : "",
    ...(bound.dateWritten && { written: bound.dateWritten }),
  };
}

/**
 * A bound as the API takes it. A custom-calendar date sends its value or what
 * the author wrote; the API writes the label.
 */
export function boundInput(
  bound: BoundDraft,
  mode: TimelineMode,
): EntityNameBoundInput | null {
  switch (bound.kind) {
    case "open":
      return null;
    case "event":
      return bound.eventId ? { eventId: bound.eventId } : null;
    case "date":
      if (bound.written) return { dateWritten: bound.written };
      if (mode === "custom") {
        const value = bound.dateValue.trim();
        return value ? { dateValue: Number(value) } : null;
      }
      // The API keeps a stored "2040-03" when it is sent 2040-03-01 as the
      // date, so that older clients don't lose the month.
      if (bound.written === null && bound.date) {
        return { dateWritten: bound.date };
      }
      return bound.date.trim() ? { date: bound.date.trim() } : null;
  }
}

/** A date bound where the calendar puts it, or null when it has no date. */
export function boundDate(
  bound: Extract<BoundDraft, { kind: "date" }>,
  mode: TimelineMode,
): WorldDate | null {
  const text = (mode === "custom" ? bound.dateValue : bound.date).trim();
  if (!text) return null;
  const value = mode === "custom" ? Number(text) : parseIsoDate(text);
  return value === null || !Number.isFinite(value)
    ? null
    : { value, written: bound.written ?? null };
}

/** A bound in words; `eventName` gives an event's name while it is known. */
export function boundDraftText(
  bound: BoundDraft,
  eventName: (eventId: string) => string | undefined,
): string {
  switch (bound.kind) {
    case "open":
      return BOUND_KINDS.open;
    case "event":
      return eventName(bound.eventId) ?? "An event";
    case "date":
      // A standard date less exact than a day has its first day as the date.
      if (bound.written && parseIsoDate(bound.date) !== null) {
        return bound.written;
      }
      return bound.date || bound.dateValue || "No date";
  }
}

/** The first problem among the bounds, such as a date that isn't one; null when none. */
export function boundsProblem(bounds: readonly BoundDraft[]): string | null {
  for (const bound of bounds) {
    if (bound.kind === "date" && bound.problem) return bound.problem;
  }
  return null;
}

/**
 * The world's timeline events and calendar, which the period fields need.
 * They are empty and null until they load; a failed load leaves them so and
 * returns a message to show.
 */
export function usePeriodTimeline(projectSlug: string): {
  events: TimelineEvent[];
  calendar: ChartCalendar | null;
  mode: TimelineMode | null;
  loadError: string | null;
} {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [calendar, setCalendar] = useState<ChartCalendar | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    Promise.all([
      api<TimelineEvent[]>(`/projects/${projectSlug}/timeline`),
      api<TimelineConfig>(`/projects/${projectSlug}/timeline-config`),
    ])
      .then(([loadedEvents, config]) => {
        if (stale) return;
        setEvents(loadedEvents);
        setCalendar(chartCalendar(config));
      })
      .catch((err: unknown) => {
        if (stale) return;
        setLoadError(
          err instanceof ApiError
            ? `Couldn't load the timeline for periods: ${err.message}`
            : "Couldn't load the timeline for periods",
        );
      });
    return () => {
      stale = true;
    };
  }, [projectSlug]);

  return { events, calendar, mode: calendar?.mode ?? null, loadError };
}

/** One end of a period: open, a timeline event, or a date. */
export function BoundField({
  id,
  label,
  openLabel = BOUND_KINDS.open,
  bound,
  events,
  calendar,
  onChange,
}: {
  id: string;
  label: string;
  /** What having neither an event nor a date is called. */
  openLabel?: string;
  bound: BoundDraft;
  events: TimelineEvent[];
  /** The world's calendar; null while it loads. */
  calendar: ChartCalendar | null;
  onChange: (bound: BoundDraft) => void;
}) {
  const setKind = (kind: BoundDraft["kind"]) => {
    if (kind === bound.kind) return;
    if (kind === "open") onChange(OPEN);
    else if (kind === "event") onChange({ kind: "event", eventId: "" });
    else onChange({ kind: "date", date: "", dateValue: "" });
  };

  const kinds = { ...BOUND_KINDS, open: openLabel };
  return (
    <div className="space-y-1">
      <Label htmlFor={`${id}-kind`} className="text-xs">
        {label}
      </Label>
      <div className="flex gap-2">
        <Select
          items={kinds}
          value={bound.kind}
          onValueChange={(v) => v && setKind(v as BoundDraft["kind"])}
        >
          <SelectTrigger
            id={`${id}-kind`}
            aria-label={`${label} kind`}
            className="w-24 shrink-0"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(kinds).map(([value, text]) => (
              <SelectItem key={value} value={value}>
                {text}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {bound.kind === "event" && (
          <EventPicker
            id={`${id}-event`}
            className="min-w-0 flex-1"
            events={events}
            value={bound.eventId}
            onValueChange={(eventId) => onChange({ kind: "event", eventId })}
          />
        )}
        {bound.kind === "date" &&
          (calendar ? (
            <BoundDate
              // A calendar that loads after the field mounted, or one with
              // other labels, reads the date afresh.
              key={`${calendar.mode}-${hasBeforeZeroLabels(calendar)}`}
              id={`${id}-date`}
              label={label}
              bound={bound}
              calendar={calendar}
              onChange={onChange}
            />
          ) : (
            <Input
              aria-label={`${label} date`}
              className="min-w-0 flex-1"
              disabled
              placeholder="Loading the calendar..."
            />
          ))}
      </div>
      {bound.kind === "date" && bound.problem && (
        <p role="alert" className="text-xs text-destructive">
          {bound.problem}
        </p>
      )}
    </div>
  );
}

/**
 * A bound's date in the world's calendar, with the same input the timeline
 * event card uses. The form keeps the date as the API takes it (an ISO date,
 * or a custom calendar's signed value); this field keeps what the author
 * typed, so a side of zero chosen before the number, or a number that isn't
 * one yet, stays on screen.
 */
function BoundDate({
  id,
  label,
  bound,
  calendar,
  onChange,
}: {
  id: string;
  label: string;
  bound: Extract<BoundDraft, { kind: "date" }>;
  calendar: ChartCalendar;
  onChange: (bound: BoundDraft) => void;
}) {
  const [draft, setDraft] = useState<DateDraft>(() =>
    boundDateDraft(bound, calendar),
  );
  const change = (next: DateDraft) => {
    setDraft(next);
    if (monthsOf(calendar)) {
      // An unreadable date keeps the last date the field read, with the
      // problem that keeps the form from saving.
      const read = draftDate({ ...next, unreadable: undefined }, calendar);
      const written = read?.written ?? null;
      const standard = calendar.mode === "standard";
      const shownLabel = read && !standard ? dateLabel(read, calendar) : null;
      onChange({
        kind: "date",
        date: shownLabel ?? (read ? formatIsoDate(read.value) : ""),
        dateValue: read && !standard ? String(read.value) : "",
        ...((written || bound.written !== undefined) && { written }),
        ...(next.unreadable && {
          problem: unreadableDateMessage(
            `${label.toLowerCase()} date`,
            calendar,
          ),
        }),
      });
      return;
    }
    const value = draftDate(next, calendar)?.value ?? null;
    const text = next.text.trim();
    if (value === null && text !== "") {
      // Kept as typed, with the problem that keeps the form from saving: a
      // number below zero can't be sent as typed, since the side select, not
      // the sign, says which side of zero it is on.
      onChange({
        kind: "date",
        date: bound.date,
        dateValue: text,
        problem: dateProblem(calendar),
      });
      return;
    }
    onChange({
      kind: "date",
      date: bound.date,
      dateValue: value === null ? "" : String(value),
    });
  };
  return (
    <div className="min-w-0 flex-1">
      <CalendarDateField
        id={id}
        label={`${label} date`}
        hideLabel
        draft={draft}
        calendar={calendar}
        onChange={change}
      />
    </div>
  );
}

function dateProblem(calendar: ChartCalendar): string {
  if (!hasBeforeZeroLabels(calendar)) return "Enter the date as a number.";
  const before = zeroSideLabel("before", calendar);
  const after = zeroSideLabel("after", calendar);
  return `Enter the years without a minus sign, and choose ${before} or ${after}.`;
}

function boundDateDraft(
  bound: Extract<BoundDraft, { kind: "date" }>,
  calendar: ChartCalendar,
): DateDraft {
  if (monthsOf(calendar)) {
    return {
      text: calendar.mode === "standard" ? bound.date : bound.dateValue,
      side: "after",
      ...(bound.written && { written: bound.written }),
      ...(bound.problem && { unreadable: true }),
    };
  }
  const value = Number(bound.dateValue);
  if (
    bound.problem ||
    bound.dateValue.trim() === "" ||
    !Number.isFinite(value)
  ) {
    return { text: bound.dateValue, side: "after" };
  }
  return dateDraftOf({ value, written: null }, calendar);
}
