"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { api, ApiError } from "@/lib/api";
import { useLivePage } from "@/lib/live/live-page";
import type { Era, TimelineEvent } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { CreateTimelineEventDialog } from "@/components/dialogs/create-timeline-event-dialog";
import { CreateEraDialog } from "@/components/dialogs/create-era-dialog";
import { EditTimelineEventSheet } from "@/components/edit-timeline-event-sheet";
import { EditEraSheet } from "@/components/edit-era-sheet";
import {
  TimelineChart,
  type TimelineChartHandle,
} from "@/components/timeline-chart/timeline-chart";
import { MonthView } from "@/components/timeline-chart/month-view";
import { useTimelineEditor } from "@/components/timeline-chart/use-timeline-editor";
import { StatusChangeList } from "@/components/timeline-chart/status-changes";
import { TimelineConfigPanel } from "@/components/timeline-config-panel";
import { LoadFailure } from "@/components/load-failure";
import { ListHeader } from "@/components/workspace/entity-list";
import { SectionedReferencesPreview } from "@/components/references/sectioned-references";
import { sectionsOf } from "@/lib/text-sections";
import { DEFAULT_ERA_COLOR, SIGNIFICANCE_COLORS } from "@/lib/timeline-style";
import { chartCalendar, eventPlacement } from "@/lib/timeline-chart/calendar";
import type { EraBounds } from "@/lib/timeline-chart/era-shift";
import { monthsOf, type WorldDate } from "@/lib/world-dates";
import { cn } from "@/lib/utils";
import {
  compareEventsChronologically,
  eraYearToValue,
  exactDateText,
  formatEraRange,
  timelineMode,
  type TimelineConfig,
} from "@/lib/timeline-dates";
import {
  Plus,
  Clock,
  List,
  BarChart3,
  CalendarDays,
  Layers,
} from "lucide-react";

interface TimelineData {
  events: TimelineEvent[];
  eras: Era[];
  config: TimelineConfig;
}

type View = "gantt" | "month" | "list";

/**
 * An era's bounds after the API grew it to fit an event. A bound that grew is
 * where the event is, and no longer what the author wrote.
 */
function grownBounds(
  era: Era,
  range: Pick<Era, "startDate" | "endDate">,
): EraBounds {
  return {
    startDate: range.startDate,
    endDate: range.endDate,
    startWritten: range.startDate === era.startDate ? era.startWritten : null,
    endWritten: range.endDate === era.endDate ? era.endWritten : null,
  };
}

/** A record that a link to the timeline asks for; a new object asks again. */
type Asked = { kind: "event" | "era"; id: string };

function askedIn(params: URLSearchParams): Asked | null {
  const event = params.get("event");
  if (event) return { kind: "event", id: event };
  const era = params.get("era");
  return era ? { kind: "era", id: era } : null;
}

/**
 * The event or era that `?event=<id>` or `?era=<id>` names. The page then
 * takes it out of the address, so the same link works a second time.
 */
function useAsked(
  onAsked: (asked: Asked) => void,
): [asked: Asked | null, forget: () => void] {
  const params = useSearchParams();
  const [asked, setAsked] = useState<Asked | null>(null);
  const [seen, setSeen] = useState("");
  const address = params.toString();
  if (address !== seen) {
    setSeen(address);
    const next = askedIn(params);
    if (next) {
      setAsked(next);
      onAsked(next);
    }
  }
  useEffect(() => {
    if (asked) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [asked]);
  return [asked, () => setAsked(null)];
}

export default function TimelinePage() {
  const params = useRouteParams<{ slug: string }>();
  const { project } = useProject();
  const readOnly = useWorldReadOnly();
  const [data, setData] = useState<TimelineData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>("gantt");
  const chartRef = useRef<TimelineChartHandle>(null);
  // The chart shows an event with its card; the list has the eras' headings.
  const [asked, forgetAsked] = useAsked(({ kind }) =>
    setView(kind === "event" ? "gantt" : "list"),
  );

  const [eventDialogOpen, setEventDialogOpen] = useState(false);
  // Every open remounts the dialogs with a new key and a fresh form.
  const [eventDialogKey, setEventDialogKey] = useState(0);
  // The day of the month view that the new event was added on.
  const [newEventDate, setNewEventDate] = useState<WorldDate | null>(null);
  const [editingEvent, setEditingEvent] = useState<TimelineEvent | null>(null);
  const [eraDialogOpen, setEraDialogOpen] = useState(false);
  const [eraDialogKey, setEraDialogKey] = useState(0);
  const [editingEra, setEditingEra] = useState<Era | null>(null);
  const [eraSheetOpen, setEraSheetOpen] = useState(false);
  const [eraSheetKey, setEraSheetKey] = useState(0);

  // While the person drags on the chart, or its changes are being saved.
  const [chartBusy, setChartBusy] = useState(false);

  const load = useCallback(async (): Promise<TimelineData> => {
    const [events, eras, config] = await Promise.all([
      api<TimelineEvent[]>(`/projects/${params.slug}/timeline`),
      api<Era[]>(`/projects/${params.slug}/timeline/eras`),
      api<TimelineConfig>(`/projects/${params.slug}/timeline-config`),
    ]);
    return { events, eras, config };
  }, [params.slug]);
  const reload = useCallback(
    () =>
      load().then(
        (loaded) => {
          setData(loaded);
          setLoadError(null);
        },
        (err: unknown) => {
          setLoadError(
            err instanceof ApiError
              ? err.message
              : "Couldn't load the timeline",
          );
        },
      ),
    [load],
  );
  useEffect(() => {
    void reload();
  }, [reload]);
  useLivePage({
    page: { kind: "Timeline" },
    shown: data,
    load,
    show: setData,
    hold: chartBusy,
  });

  if (loadError && !data) {
    return <LoadFailure message={loadError} onRetry={() => void reload()} />;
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
      era.id === range.id ? { ...era, ...grownBounds(era, range) } : era,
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

  const handleEraSaved = (era: Era) => {
    update((prev) => ({
      ...prev,
      eras: prev.eras.some((e) => e.id === era.id)
        ? prev.eras.map((e) => (e.id === era.id ? era : e))
        : [...prev.eras, era],
    }));
  };

  /** Takes a moved era's range and its moved events. */
  const handleEraShifted = (
    moved: Pick<Era, "id"> & EraBounds,
    movedEvents: TimelineEvent[],
  ) => {
    const byId = new Map(movedEvents.map((event) => [event.id, event]));
    update((prev) => ({
      ...prev,
      eras: prev.eras.map((era) =>
        era.id === moved.id
          ? {
              ...era,
              startDate: moved.startDate,
              endDate: moved.endDate,
              startWritten: moved.startWritten,
              endWritten: moved.endWritten,
            }
          : era,
      ),
      events: prev.events.map((event) => byId.get(event.id) ?? event),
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

  // In the Gantt view, New event adds the event on the chart and opens its
  // card there; the List view, and an empty timeline, use the dialog.
  const openNewEvent = (date?: WorldDate) => {
    if (!date && view === "gantt" && chartRef.current) {
      chartRef.current.addEvent();
      return;
    }
    setNewEventDate(date ?? null);
    setEventDialogKey((k) => k + 1);
    setEventDialogOpen(true);
  };

  const openNewEra = () => {
    setEraDialogKey((k) => k + 1);
    setEraDialogOpen(true);
  };

  const openEra = (era: Era) => {
    setEditingEra(era);
    setEraSheetKey((k) => k + 1);
    setEraSheetOpen(true);
  };

  const calendar = chartCalendar(config);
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
            {!isEmpty && (
              <ViewToggle
                view={view}
                hasMonths={monthsOf(calendar) !== null}
                onChange={(next) => {
                  forgetAsked();
                  setView(next);
                }}
              />
            )}
            {!readOnly && (
              <>
                <Button variant="outline" onClick={openNewEra}>
                  <Layers />
                  New era
                </Button>
                <Button onClick={() => openNewEvent()}>
                  <Plus />
                  New event
                </Button>
              </>
            )}
          </>
        }
      />

      <div className="mt-8">
        {isEmpty ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
            <Clock className="mb-4 size-10 text-muted-foreground" />
            <p className="mb-1 text-lg font-medium">No timeline events yet</p>
            {!readOnly && (
              <>
                <p className="mb-6 text-sm text-muted-foreground">
                  Add events to build your world&apos;s history, and group them
                  into eras.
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
              </>
            )}
          </div>
        ) : view === "gantt" ? (
          <>
            <TimelineConfigPanel
              projectId={project.id}
              projectSlug={params.slug}
              config={config}
              onSaved={(saved) =>
                update((prev) => ({ ...prev, config: saved }))
              }
            />
            <EditableTimelineChart
              ref={chartRef}
              events={events}
              eras={eras}
              config={config}
              projectId={project.id}
              projectSlug={params.slug}
              eventToShow={asked?.kind === "event" ? asked : null}
              onEraOpen={openEra}
              onSaved={handleEventSaved}
              onCreated={(event) =>
                update((prev) => ({
                  ...prev,
                  events: [...prev.events, event],
                  eras: withEraRange(prev, event),
                }))
              }
              onDeleted={handleEventDeleted}
              onEraShifted={handleEraShifted}
              onReload={reload}
              onBusyChange={setChartBusy}
            />
          </>
        ) : view === "month" && monthsOf(calendar) ? (
          <MonthView
            items={events.flatMap((event) => {
              const placement = eventPlacement(event, calendar);
              return placement
                ? [
                    {
                      id: event.id,
                      name: event.name,
                      placement,
                      color: SIGNIFICANCE_COLORS[event.significance],
                    },
                  ]
                : [];
            })}
            calendar={calendar}
            openAt={
              calendar.mode === "standard" && config.timelineStart !== null
                ? eraYearToValue(config.timelineStart)
                : config.timelineStart
            }
            onOpen={
              readOnly
                ? undefined
                : (id) =>
                    setEditingEvent(events.find((e) => e.id === id) ?? null)
            }
            onAddOn={readOnly ? undefined : (date) => openNewEvent(date)}
          />
        ) : (
          <TimelineList
            events={events}
            eras={eras}
            config={config}
            projectSlug={params.slug}
            eraToShow={asked?.kind === "era" ? asked : null}
            onEventClick={readOnly ? undefined : setEditingEvent}
            onEraClick={readOnly ? undefined : openEra}
          />
        )}
      </div>

      <CreateTimelineEventDialog
        key={eventDialogKey}
        open={eventDialogOpen}
        onOpenChange={setEventDialogOpen}
        projectSlug={params.slug}
        onCreated={handleEventCreated}
        initialDate={
          newEventDate ? { date: newEventDate, calendar } : undefined
        }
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
          key={`edit-era-${eraSheetKey}`}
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

/**
 * The chart with editing. The workspace is open only to the world's owner,
 * who can edit it unless the world is read-only; then the chart shows events
 * without editing and era names don't open the era form.
 */
function EditableTimelineChart({
  events,
  eras,
  config,
  projectId,
  projectSlug,
  eventToShow,
  onEraOpen,
  onSaved,
  onCreated,
  onDeleted,
  onEraShifted,
  onReload,
  onBusyChange,
  ref,
}: {
  ref: React.Ref<TimelineChartHandle>;
  events: TimelineEvent[];
  eras: Era[];
  config: TimelineConfig;
  projectId: string;
  projectSlug: string;
  eventToShow: { id: string } | null;
  onEraOpen: (era: Era) => void;
  onSaved: (event: TimelineEvent) => void;
  onCreated: (event: TimelineEvent) => void;
  onDeleted: (id: string) => void;
  onEraShifted: (
    era: Pick<Era, "id"> & EraBounds,
    events: TimelineEvent[],
  ) => void;
  onReload: () => Promise<void>;
  onBusyChange: (busy: boolean) => void;
}) {
  const readOnly = useWorldReadOnly();
  const editing = useTimelineEditor({
    projectId,
    projectSlug,
    calendar: chartCalendar(config),
    events,
    eras,
    onSaved,
    onCreated,
    onDeleted,
    onEraShifted,
    onReload,
  });
  const [dragging, setDragging] = useState(false);
  const busy = dragging || editing.saving;
  useEffect(() => {
    if (!busy) return;
    onBusyChange(true);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);
  return (
    <TimelineChart
      ref={ref}
      events={events}
      eras={eras}
      config={config}
      projectSlug={projectSlug}
      editing={readOnly ? undefined : editing}
      onDraggingChange={setDragging}
      eventToShow={eventToShow}
      onEraOpen={
        readOnly
          ? undefined
          : (eraId) => {
              const era = eras.find((e) => e.id === eraId);
              if (era) onEraOpen(era);
            }
      }
    />
  );
}

function ViewToggle({
  view,
  hasMonths,
  onChange,
}: {
  view: View;
  /** A world that counts in plain numbers has no month to show. */
  hasMonths: boolean;
  onChange: (view: View) => void;
}) {
  const options: { value: View; label: string; icon: typeof List }[] = [
    { value: "gantt", label: "Gantt", icon: BarChart3 },
    { value: "month", label: "Month", icon: CalendarDays },
    { value: "list", label: "List", icon: List },
  ];
  return (
    <div
      role="group"
      aria-label="Timeline view"
      className="flex rounded-lg border p-0.5"
    >
      {options
        .filter(({ value }) => hasMonths || value !== "month")
        .map(({ value, label, icon: Icon }) => (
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
 * first), with events outside any era last. Without the click handlers, as
 * in a read-only world, events and eras are plain text.
 */
function TimelineList({
  events,
  eras,
  config,
  projectSlug,
  eraToShow,
  onEventClick,
  onEraClick,
}: {
  events: TimelineEvent[];
  eras: Era[];
  config: TimelineConfig;
  projectSlug: string;
  /** The era to scroll to and outline. */
  eraToShow: { id: string } | null;
  /** Opens the event's edit form. */
  onEventClick?: (event: TimelineEvent) => void;
  /** Opens the era's edit form. */
  onEraClick?: (era: Era) => void;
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

  const shownEraRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (eraToShow) shownEraRef.current?.scrollIntoView({ block: "start" });
  }, [eraToShow]);

  return (
    <div className="space-y-8">
      {groups.map(({ era, events: eraEvents }) => (
        <section
          key={era.id}
          ref={era.id === eraToShow?.id ? shownEraRef : undefined}
          aria-labelledby={`era-${era.id}`}
          className={cn(
            "scroll-mt-6",
            era.id === eraToShow?.id &&
              "rounded-xl outline-2 outline-offset-8 outline-ring",
          )}
        >
          <EraHeading era={era} config={config} onClick={onEraClick} />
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

/** An era's name and range, a button that opens the era when clickable. */
function EraHeading({
  era,
  config,
  onClick,
}: {
  era: Era;
  config: TimelineConfig;
  onClick?: (era: Era) => void;
}) {
  const content = (
    <>
      <span
        aria-hidden
        className="h-3 w-1 shrink-0 self-center rounded-full"
        style={{ backgroundColor: era.color || DEFAULT_ERA_COLOR }}
      />
      <h2
        id={`era-${era.id}`}
        className={cn(
          "text-lg",
          onClick && "group-hover:underline group-hover:underline-offset-4",
        )}
      >
        {era.name}
      </h2>
      <span className="font-mono text-xs text-muted-foreground">
        {formatEraRange(era, config)}
      </span>
    </>
  );
  const className = "group mb-3 flex w-full items-baseline gap-3 text-left";
  return onClick ? (
    <button type="button" onClick={() => onClick(era)} className={className}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}

function EventRows({
  events,
  projectSlug,
  onEventClick,
}: {
  events: TimelineEvent[];
  projectSlug: string;
  onEventClick?: (event: TimelineEvent) => void;
}) {
  return (
    <ul className="divide-y rounded-xl border">
      {events.map((event) => (
        <li
          key={event.id}
          className={cn(
            "relative flex items-start gap-4 px-4 py-3",
            onEventClick && "transition-colors hover:bg-muted/50",
          )}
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
              {onEventClick ? (
                <button
                  type="button"
                  onClick={() => onEventClick(event)}
                  className="text-left font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                >
                  {event.name}
                </button>
              ) : (
                <span className="font-medium">{event.name}</span>
              )}
              <span className="font-mono text-xs text-muted-foreground">
                {exactDateText(event.date, event.dateWritten)}
                {event.endDate &&
                  ` to ${exactDateText(event.endDate, event.endDateWritten)}`}
              </span>
            </div>
            {event.description && (
              // A row that can't be opened shows the whole description.
              <p
                className={cn(
                  "pointer-events-none relative mt-0.5 text-sm text-muted-foreground [&_a]:pointer-events-auto",
                  onEventClick && "line-clamp-2",
                )}
              >
                <SectionedReferencesPreview
                  projectSlug={projectSlug}
                  text={event.description}
                  sections={sectionsOf(event)}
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
            <StatusChangeList
              changes={event.statusChanges}
              className="pointer-events-none relative mt-1.5 text-xs"
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
