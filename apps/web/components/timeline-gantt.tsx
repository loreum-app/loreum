"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { api, ApiError } from "@/lib/api";
import type { Era, TimelineEvent } from "@loreum/types";
import { GanttChart } from "./gantt/gantt-chart";
import type { ColumnShift, DragMode, GanttEvent } from "./gantt/gantt-types";
import {
  buildRange,
  eventDatePatch,
  toGanttEra,
  toGanttEvent,
} from "./gantt/gantt-adapter";
import type { NewEventDefaults } from "./dialogs/create-timeline-event-dialog";
import {
  customDateLabel,
  formatIsoDate,
  timelineMode,
  type TimelineConfig,
} from "@/lib/timeline-dates";

interface TimelineGanttProps {
  events: TimelineEvent[];
  eras: Era[];
  config: TimelineConfig;
  projectSlug: string;
  onEventClick: (event: TimelineEvent) => void;
  onEraClick: (era: Era) => void;
  /** An event saved from the chart, with its era's range after any growth. */
  onEventSaved: (event: TimelineEvent) => void;
  /** An era and the events in it after a move. */
  onEraMoved: (result: { era: Era; events: TimelineEvent[] }) => void;
  /** Reloads events and eras, after a failure leaves their state unknown. */
  onReload: () => void;
  /** Opens the new event dialog, starting where the chart was clicked. */
  onCreateAt: (defaults?: NewEventDefaults) => void;
}

/**
 * The gantt view of a project's timeline. Saves drags and renames from the
 * chart, showing each change at once and reverting it if the save fails.
 */
export function TimelineGantt({
  events,
  eras,
  config,
  projectSlug,
  onEventClick,
  onEraClick,
  onEventSaved,
  onEraMoved,
  onReload,
  onCreateAt,
}: TimelineGanttProps) {
  // Changes sent to the server and not yet confirmed, shown in the meantime.
  const [pendingEvents, setPendingEvents] = useState<
    Record<string, TimelineEvent>
  >({});
  const [pendingEraMove, setPendingEraMove] = useState<{
    eraId: string;
    delta: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mode = timelineMode(config);
  if (
    mode === "custom" &&
    (config.timelineStart == null || config.timelineEnd == null)
  ) {
    return (
      <div className="rounded-xl border border-dashed py-12 text-center">
        <p className="text-sm text-muted-foreground">
          Set a start and end value in the timeline settings to use the gantt
          view.
        </p>
      </div>
    );
  }

  const shownEvents = events.map((event) => pendingEvents[event.id] ?? event);
  const range = buildRange(config, shownEvents, eras);
  const eraColors = new Map(
    eras.map((era) => [era.id, toGanttEra(era, config).color]),
  );

  const ganttEvents: GanttEvent[] = [];
  for (const event of shownEvents) {
    const bar = toGanttEvent(event, config, range, eraColors);
    if (!bar) continue;
    if (pendingEraMove && bar.eraId === pendingEraMove.eraId) {
      bar.start += pendingEraMove.delta;
      bar.end += pendingEraMove.delta;
    }
    ganttEvents.push(bar);
  }
  const ganttEras = eras.map((era) => {
    const bar = toGanttEra(era, config);
    if (pendingEraMove?.eraId === era.id) {
      bar.start += pendingEraMove.delta;
      bar.end += pendingEraMove.delta;
    }
    return bar;
  });

  const eventById = new Map(events.map((e) => [e.id, e]));
  const eraById = new Map(eras.map((e) => [e.id, e]));

  const failureMessage = (err: unknown, action: string) =>
    err instanceof ApiError && err.message
      ? `Couldn't ${action}: ${err.message}`
      : `Couldn't ${action}. Check your connection and try again.`;

  const saveEvent = async (
    event: TimelineEvent,
    body: Partial<TimelineEvent>,
  ) => {
    const eventId = event.id;
    if (Object.keys(body).length === 0) return;

    setError(null);
    setPendingEvents((prev) => ({ ...prev, [eventId]: { ...event, ...body } }));
    const clearPending = () =>
      setPendingEvents((prev) => {
        const next = { ...prev };
        delete next[eventId];
        return next;
      });
    try {
      const saved = await api<TimelineEvent>(
        `/projects/${projectSlug}/timeline/${eventId}`,
        { method: "PATCH", body: JSON.stringify(body) },
      );
      onEventSaved(saved);
      clearPending();
    } catch (err) {
      clearPending();
      setError(failureMessage(err, `save "${event.name}"`));
    }
  };

  const handleEventMoved = (
    eventId: string,
    mode: DragMode,
    shift: ColumnShift,
  ) => {
    const event = eventById.get(eventId);
    if (event) saveEvent(event, eventDatePatch(event, { mode, shift }, config));
  };

  const handleEventRenamed = (eventId: string, name: string) => {
    const event = eventById.get(eventId);
    if (event) saveEvent(event, { name });
  };

  const handleEraMoved = async (eraId: string, move: ColumnShift) => {
    const era = eraById.get(eraId);
    if (!era) return;
    setError(null);
    setPendingEraMove({ eraId, delta: move.delta });
    try {
      const result = await api<{ era: Era; events: TimelineEvent[] }>(
        `/projects/${projectSlug}/timeline/eras/${era.slug}/shift`,
        {
          method: "POST",
          body: JSON.stringify({ amount: move.amount, unit: move.unit }),
        },
      );
      onEraMoved(result);
      setPendingEraMove(null);
    } catch (err) {
      setPendingEraMove(null);
      setError(failureMessage(err, `move "${era.name}"`));
      onReload();
    }
  };

  const handleCreateAt = (value: number, eraId?: string) => {
    const eraSlug = eraId ? eraById.get(eraId)?.slug : undefined;
    if (mode === "standard") {
      onCreateAt({ date: formatIsoDate(value), eraSlug });
    } else {
      const rounded = Math.round(value);
      onCreateAt({
        date: customDateLabel(rounded, config),
        dateValue: rounded,
        eraSlug,
      });
    }
  };

  return (
    <div>
      {error && (
        <div
          role="alert"
          className="mb-3 flex items-start justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          <p>{error}</p>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Dismiss"
            onClick={() => setError(null)}
          >
            <X />
          </Button>
        </div>
      )}
      <GanttChart
        events={ganttEvents}
        eras={ganttEras}
        range={range}
        onEventClick={(id) => {
          const event = eventById.get(id);
          if (event) onEventClick(event);
        }}
        onEventMoved={handleEventMoved}
        onEventRenamed={handleEventRenamed}
        onEraClick={(id) => {
          const era = eraById.get(id);
          if (era) onEraClick(era);
        }}
        onEraMoved={handleEraMoved}
        onCreateAt={handleCreateAt}
        onAddEvent={() => onCreateAt()}
      />
    </div>
  );
}
