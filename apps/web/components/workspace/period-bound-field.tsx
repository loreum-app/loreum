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
  timelineMode,
  type TimelineConfig,
  type TimelineMode,
} from "@/lib/timeline-dates";
import { EventPicker } from "./event-picker";

/*
 * One end of a period, as other names and relationships edit it: open, a
 * timeline event, or a date in the world's calendar.
 */

/** One end of a period as the form holds it. */
export type BoundDraft =
  | { kind: "open" }
  | { kind: "event"; eventId: string }
  | { kind: "date"; date: string; dateValue: string };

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
  };
}

/**
 * A bound as the API takes it. A custom-calendar date sends its value only;
 * the API writes the label from the world's prefix and suffix.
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
      if (mode === "custom") {
        const value = bound.dateValue.trim();
        return value ? { dateValue: Number(value) } : null;
      }
      return bound.date.trim() ? { date: bound.date.trim() } : null;
  }
}

/**
 * The world's timeline events and calendar mode, which the period fields
 * need. Both are empty and null until they load; a failed load leaves them
 * so and returns a message to show.
 */
export function usePeriodTimeline(projectSlug: string): {
  events: TimelineEvent[];
  mode: TimelineMode | null;
  loadError: string | null;
} {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [mode, setMode] = useState<TimelineMode | null>(null);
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
        setMode(timelineMode(config));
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

  return { events, mode, loadError };
}

/** One end of a period: open, a timeline event, or a date. */
export function BoundField({
  id,
  label,
  bound,
  events,
  mode,
  onChange,
}: {
  id: string;
  label: string;
  bound: BoundDraft;
  events: TimelineEvent[];
  mode: TimelineMode | null;
  onChange: (bound: BoundDraft) => void;
}) {
  const setKind = (kind: BoundDraft["kind"]) => {
    if (kind === bound.kind) return;
    if (kind === "open") onChange(OPEN);
    else if (kind === "event") onChange({ kind: "event", eventId: "" });
    else onChange({ kind: "date", date: "", dateValue: "" });
  };

  return (
    <div className="space-y-1">
      <Label htmlFor={`${id}-kind`} className="text-xs">
        {label}
      </Label>
      <div className="flex gap-2">
        <Select
          items={BOUND_KINDS}
          value={bound.kind}
          onValueChange={(v) => v && setKind(v as BoundDraft["kind"])}
        >
          <SelectTrigger id={`${id}-kind`} className="w-24 shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(BOUND_KINDS).map(([value, text]) => (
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
          (mode === "custom" ? (
            <Input
              id={`${id}-value`}
              aria-label={`${label} value`}
              type="number"
              inputMode="decimal"
              className="min-w-0 flex-1"
              value={bound.dateValue}
              onChange={(e) =>
                onChange({ ...bound, dateValue: e.target.value })
              }
              placeholder="Timeline value"
            />
          ) : (
            <Input
              id={`${id}-date`}
              aria-label={`${label} date`}
              className="min-w-0 flex-1 font-mono"
              value={bound.date}
              onChange={(e) => onChange({ ...bound, date: e.target.value })}
              placeholder="YYYY-MM-DD"
            />
          ))}
      </div>
    </div>
  );
}
