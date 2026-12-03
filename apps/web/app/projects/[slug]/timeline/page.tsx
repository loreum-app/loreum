"use client";

import { useEffect, useState } from "react";
import { useRouteParams } from "@/lib/use-route-params";
import { api, ApiError } from "@/lib/api";
import type { Era, TimelineEvent } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  CreateTimelineEventDialog,
  type NewEventDefaults,
} from "@/components/dialogs/create-timeline-event-dialog";
import { CreateEraDialog } from "@/components/dialogs/create-era-dialog";
import { EditTimelineEventSheet } from "@/components/edit-timeline-event-sheet";
import { EditEraSheet } from "@/components/edit-era-sheet";
import { TimelineGantt } from "@/components/timeline-gantt";
import { TimelineConfigPanel } from "@/components/timeline-config-panel";
import { LoadFailure } from "@/components/load-failure";
import { ListHeader } from "@/components/workspace/entity-list";
import { InlineReferences } from "@/components/references/inline-references";
import { SIGNIFICANCE_COLORS } from "@/components/gantt/gantt-utils";
import { DEFAULT_ERA_COLOR } from "@/components/gantt/gantt-adapter";
import {
  compareEventsChronologically,
  formatEraRange,
  timelineMode,
  type TimelineConfig,
} from "@/lib/timeline-dates";
import { Plus, Clock, List, BarChart3, Layers } from "lucide-react";

interface TimelineData {
  events: TimelineEvent[];
  eras: Era[];
  config: TimelineConfig;
}

type View = "gantt" | "list";

export default function TimelinePage() {
  const params = useRouteParams<{ slug: string }>();
  const [data, setData] = useState<TimelineData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View>("list");

  const [eventDialogOpen, setEventDialogOpen] = useState(false);
  // The dialogs read their starting values on mount, so every open remounts
  // them with a new key and a fresh form.
  const [eventDefaults, setEventDefaults] = useState<NewEventDefaults>();
  const [eventDialogKey, setEventDialogKey] = useState(0);
  const [editingEvent, setEditingEvent] = useState<TimelineEvent | null>(null);
  const [eraDialogOpen, setEraDialogOpen] = useState(false);
  const [eraDialogKey, setEraDialogKey] = useState(0);
  const [editingEra, setEditingEra] = useState<Era | null>(null);
  const [eraSheetOpen, setEraSheetOpen] = useState(false);

  useEffect(() => {
    Promise.all([
      api<TimelineEvent[]>(`/projects/${params.slug}/timeline`),
      api<Era[]>(`/projects/${params.slug}/timeline/eras`),
      api<TimelineConfig>(`/projects/${params.slug}/timeline-config`),
    ])
      .then(([events, eras, config]) => {
        setData({ events, eras, config });
        setLoadError(null);
      })
      .catch((err: unknown) => {
        setLoadError(
          err instanceof ApiError ? err.message : "Couldn't load the timeline",
        );
      });
  }, [params.slug, attempt]);

  const reload = () => setAttempt((n) => n + 1);

  if (loadError && !data) {
    return <LoadFailure message={loadError} onRetry={reload} />;
  }
  if (!data) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  const { events, eras, config } = data;
  const update = (change: (prev: TimelineData) => TimelineData) =>
    setData((prev) => (prev ? change(prev) : prev));

  /** Takes an era's range from an event response, where the server may have grown it. */
  const withEraRange = (prev: TimelineData, event: TimelineEvent) => {
    const range = event.era;
    if (!range) return prev.eras;
    return prev.eras.map((era) =>
      era.id === range.id
        ? { ...era, startDate: range.startDate, endDate: range.endDate }
        : era,
    );
  };

  const handleEventCreated = (event: TimelineEvent) => {
    update((prev) => ({
      ...prev,
      events: [...prev.events, event],
      eras: withEraRange(prev, event),
    }));
    setEventDialogOpen(false);
  };

  const handleEventSaved = (event: TimelineEvent) => {
    update((prev) => ({
      ...prev,
      events: prev.events.map((e) => (e.id === event.id ? event : e)),
      eras: withEraRange(prev, event),
    }));
  };

  const handleEventDeleted = (id: string) => {
    update((prev) => ({
      ...prev,
      events: prev.events.filter((e) => e.id !== id),
    }));
  };

  const handleEraMoved = (moved: { era: Era; events: TimelineEvent[] }) => {
    const byId = new Map(moved.events.map((e) => [e.id, e]));
    update((prev) => ({
      ...prev,
      events: prev.events.map((e) => byId.get(e.id) ?? e),
      eras: prev.eras.map((era) => (era.id === moved.era.id ? moved.era : era)),
    }));
  };

  const handleEraSaved = (era: Era) => {
    update((prev) => ({
      ...prev,
      eras: prev.eras.some((e) => e.id === era.id)
        ? prev.eras.map((e) => (e.id === era.id ? era : e))
        : [...prev.eras, era],
    }));
  };

  const handleEraDeleted = (era: Era) => {
    update((prev) => ({
      ...prev,
      eras: prev.eras.filter((e) => e.id !== era.id),
      events: prev.events.map((e) =>
        e.eraId === era.id || e.era?.id === era.id
          ? { ...e, eraId: null, era: null }
          : e,
      ),
    }));
  };

  const openNewEvent = (defaults?: NewEventDefaults) => {
    setEventDefaults(defaults);
    setEventDialogKey((k) => k + 1);
    setEventDialogOpen(true);
  };

  const openNewEra = () => {
    setEraDialogKey((k) => k + 1);
    setEraDialogOpen(true);
  };

  const openEra = (era: Era) => {
    setEditingEra(era);
    setEraSheetOpen(true);
  };

  const isEmpty = events.length === 0 && eras.length === 0;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow="Chronology"
        title="Timeline"
        description="Events and eras in your world's history."
        count={events.length}
        actions={
          <>
            {!isEmpty && <ViewToggle view={view} onChange={setView} />}
            <Button variant="outline" onClick={openNewEra}>
              <Layers />
              New era
            </Button>
            <Button onClick={() => openNewEvent()}>
              <Plus />
              New event
            </Button>
          </>
        }
      />

      <div className="mt-8">
        {isEmpty ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
            <Clock className="mb-4 size-10 text-muted-foreground" />
            <p className="mb-1 text-lg font-medium">No timeline events yet</p>
            <p className="mb-6 text-sm text-muted-foreground">
              Add events to build your world&apos;s history, and group them into
              eras.
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={openNewEra}>
                <Layers />
                New era
              </Button>
              <Button onClick={() => openNewEvent()}>
                <Plus />
                New event
              </Button>
            </div>
          </div>
        ) : view === "gantt" ? (
          <>
            <TimelineConfigPanel
              key={JSON.stringify(config)}
              projectSlug={params.slug}
              config={config}
              onSaved={(saved) =>
                update((prev) => ({ ...prev, config: saved }))
              }
            />
            <TimelineGantt
              events={events}
              eras={eras}
              config={config}
              projectSlug={params.slug}
              onEventClick={setEditingEvent}
              onEraClick={openEra}
              onEventSaved={handleEventSaved}
              onEraMoved={handleEraMoved}
              onReload={reload}
              onCreateAt={openNewEvent}
            />
          </>
        ) : (
          <TimelineList
            events={events}
            eras={eras}
            config={config}
            projectSlug={params.slug}
            onEventClick={setEditingEvent}
            onEraClick={openEra}
          />
        )}
      </div>

      <CreateTimelineEventDialog
        key={eventDialogKey}
        defaults={eventDefaults}
        open={eventDialogOpen}
        onOpenChange={setEventDialogOpen}
        projectSlug={params.slug}
        onCreated={handleEventCreated}
      />

      <EditTimelineEventSheet
        open={!!editingEvent}
        onOpenChange={(open) => !open && setEditingEvent(null)}
        projectSlug={params.slug}
        event={editingEvent}
        onUpdated={handleEventSaved}
        onDeleted={handleEventDeleted}
      />

      <CreateEraDialog
        key={`era-${eraDialogKey}`}
        open={eraDialogOpen}
        onOpenChange={setEraDialogOpen}
        projectSlug={params.slug}
        config={config}
        onCreated={handleEraSaved}
      />

      {editingEra && (
        <EditEraSheet
          key={editingEra.id}
          era={editingEra}
          open={eraSheetOpen}
          onOpenChange={setEraSheetOpen}
          projectSlug={params.slug}
          config={config}
          onUpdated={handleEraSaved}
          onDeleted={handleEraDeleted}
        />
      )}
    </div>
  );
}

function ViewToggle({
  view,
  onChange,
}: {
  view: View;
  onChange: (view: View) => void;
}) {
  const options: { value: View; label: string; icon: typeof List }[] = [
    { value: "list", label: "List", icon: List },
    { value: "gantt", label: "Gantt", icon: BarChart3 },
  ];
  return (
    <div
      role="group"
      aria-label="Timeline view"
      className="flex rounded-lg border p-0.5"
    >
      {options.map(({ value, label, icon: Icon }) => (
        <Button
          key={value}
          size="sm"
          variant={view === value ? "secondary" : "ghost"}
          aria-pressed={view === value}
          onClick={() => onChange(value)}
        >
          <Icon />
          {label}
        </Button>
      ))}
    </div>
  );
}

/**
 * Events in chronological order, grouped under their eras (earliest era
 * first), with events outside any era last.
 */
function TimelineList({
  events,
  eras,
  config,
  projectSlug,
  onEventClick,
  onEraClick,
}: {
  events: TimelineEvent[];
  eras: Era[];
  config: TimelineConfig;
  projectSlug: string;
  onEventClick: (event: TimelineEvent) => void;
  onEraClick: (era: Era) => void;
}) {
  const sorted = [...events].sort(
    compareEventsChronologically(timelineMode(config)),
  );
  const eraIds = new Set(eras.map((era) => era.id));
  const eraOf = (event: TimelineEvent) => {
    const id = event.eraId ?? event.era?.id ?? null;
    return id && eraIds.has(id) ? id : null;
  };
  const groups = [...eras]
    .sort((a, b) => a.startDate - b.startDate)
    .map((era) => ({
      era,
      events: sorted.filter((event) => eraOf(event) === era.id),
    }));
  const withoutEra = sorted.filter((event) => eraOf(event) === null);

  return (
    <div className="space-y-8">
      {groups.map(({ era, events: eraEvents }) => (
        <section key={era.id} aria-labelledby={`era-${era.id}`}>
          <button
            type="button"
            onClick={() => onEraClick(era)}
            className="group mb-3 flex w-full items-baseline gap-3 text-left"
          >
            <span
              aria-hidden
              className="h-3 w-1 shrink-0 self-center rounded-full"
              style={{ backgroundColor: era.color || DEFAULT_ERA_COLOR }}
            />
            <h2
              id={`era-${era.id}`}
              className="text-lg group-hover:underline group-hover:underline-offset-4"
            >
              {era.name}
            </h2>
            <span className="font-mono text-xs text-muted-foreground">
              {formatEraRange(era, config)}
            </span>
          </button>
          {eraEvents.length > 0 ? (
            <EventRows
              events={eraEvents}
              projectSlug={projectSlug}
              onEventClick={onEventClick}
            />
          ) : (
            <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
              No events in this era yet.
            </p>
          )}
        </section>
      ))}

      {withoutEra.length > 0 && (
        <section aria-labelledby="era-none">
          {groups.length > 0 && (
            <h2 id="era-none" className="mb-3 text-lg">
              Outside any era
            </h2>
          )}
          <EventRows
            events={withoutEra}
            projectSlug={projectSlug}
            onEventClick={onEventClick}
          />
        </section>
      )}
    </div>
  );
}

function EventRows({
  events,
  projectSlug,
  onEventClick,
}: {
  events: TimelineEvent[];
  projectSlug: string;
  onEventClick: (event: TimelineEvent) => void;
}) {
  return (
    <ul className="divide-y rounded-xl border">
      {events.map((event) => (
        <li
          key={event.id}
          className="relative flex items-start gap-4 px-4 py-3 transition-colors hover:bg-muted/50"
        >
          <span
            aria-hidden
            className="mt-2 size-2 shrink-0 rounded-full"
            style={{ backgroundColor: SIGNIFICANCE_COLORS[event.significance] }}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              {/* The button's overlay makes the whole row open the event;
                  reference links below sit above it. */}
              <button
                type="button"
                onClick={() => onEventClick(event)}
                className="text-left font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
              >
                {event.name}
              </button>
              <span className="font-mono text-xs text-muted-foreground">
                {event.endDate
                  ? `${event.date} to ${event.endDate}`
                  : event.date}
              </span>
            </div>
            {event.description && (
              <p className="pointer-events-none relative mt-0.5 line-clamp-2 text-sm text-muted-foreground [&_a]:pointer-events-auto">
                <InlineReferences
                  projectSlug={projectSlug}
                  text={event.description}
                />
              </p>
            )}
            {(event.entities.length > 0 ||
              (event.timelineEventTags?.length ?? 0) > 0) && (
              <div className="pointer-events-none relative mt-1.5 flex flex-wrap gap-1">
                {event.entities.map((link) => (
                  <span
                    key={link.entity.id}
                    className="rounded-md bg-muted px-1.5 py-0.5 text-xs"
                  >
                    {link.entity.displayName ? (
                      <>
                        {link.entity.displayName}
                        <span className="text-muted-foreground">
                          {" "}
                          ({link.entity.name})
                        </span>
                      </>
                    ) : (
                      link.entity.name
                    )}
                  </span>
                ))}
                {event.timelineEventTags?.map((link) => (
                  <span
                    key={link.tag.id}
                    className="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-xs"
                  >
                    {link.tag.color && (
                      <span
                        className="size-1.5 rounded-full"
                        style={{ backgroundColor: link.tag.color }}
                      />
                    )}
                    {link.tag.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
