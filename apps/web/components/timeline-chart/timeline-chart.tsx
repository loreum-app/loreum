"use client";

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ChevronDown,
  GripVertical,
  Lock,
  Maximize,
  Maximize2,
  Minimize,
  Minus,
  Plus,
  Redo2,
  Search,
  Undo2,
  X,
} from "lucide-react";
import type { Era, TimelineEvent } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { cn } from "@/lib/utils";
import { DEFAULT_ERA_COLOR } from "@/lib/timeline-style";
import {
  formatEraBound,
  formatEraRange,
  type TimelineConfig,
} from "@/lib/timeline-dates";
import {
  chartCalendar,
  dragSteps,
  eraRange,
  eventPlacement,
  formatPlacement,
  placementEnd,
  placementFade,
  placementOf,
  placementPatch,
  snapDate,
  snapUnit,
  stretchedEraRange,
  type Placement,
  type SnapUnit,
  valueToEraYear,
  type Range,
} from "@/lib/timeline-chart/calendar";
import {
  axisTicks,
  clampView,
  fitView,
  panBy,
  timelineDomain,
  valueAt,
  xOf,
  zoomAround,
  type View,
} from "@/lib/timeline-chart/view";
import {
  buildRows,
  eventBox,
  matchesQuery,
  type ChartEvent,
  type ChartLayout,
  type Row,
  type Section,
} from "@/lib/timeline-chart/layout";
import {
  dragPlacement,
  samePlacement,
  type DragHandle,
} from "@/lib/timeline-chart/drag";
import {
  eraShiftFor,
  eraShiftLabel,
  shiftedEraBounds,
  shiftedEventDates,
  type EraShift,
} from "@/lib/timeline-chart/era-shift";
import { dateLabel } from "@/lib/world-dates";
import { escapeAction, type EscapeAction } from "@/lib/timeline-chart/escape";
import { dragTooltipPosition } from "@/lib/timeline-chart/tooltip";
import { useMediaQuery, useTextWidth } from "./browser-hooks";
import { ChartEventItem } from "./chart-event";
import { confirmDiscard } from "@/lib/unsaved-changes";
import { EventCard, type CardEditState } from "./event-card";
import { useFullWindow } from "./full-window";
import { OverviewStrip } from "./overview-strip";
import type { TimelineEditing } from "./use-timeline-editor";
import { sectionDraftKey } from "@/components/workspace/section-edit";

export interface TimelineChartHandle {
  /**
   * Adds a point event in the middle of the view, in the selected event's
   * era or the era there, and opens its card with the name selected.
   */
  addEvent: () => void;
}

interface TimelineChartProps {
  events: TimelineEvent[];
  eras: Era[];
  config: TimelineConfig;
  projectSlug: string;
  /** Present when the user can edit the world. */
  editing?: TimelineEditing;
  /** Opens an era's settings; its name in the section header becomes a button. */
  onEraOpen?: (eraId: string) => void;
  /** Says whether the person is dragging an event or an era. */
  onDraggingChange?: (dragging: boolean) => void;
  /** An event to bring into view with its card open; a new object asks again. */
  eventToShow?: { id: string } | null;
  /** Lets the page's own add button add an event on the chart. */
  ref?: React.Ref<TimelineChartHandle>;
}

/** Width of the event list beside the chart in the Rows layout. */
const STEP_NAMES: Record<SnapUnit, string> = {
  year: "Years",
  month: "Months",
  day: "Days",
  whole: "Whole numbers",
  tenth: "Tenths",
};

const LIST_WIDTH = 260;
/** A press that moves less than this many pixels is a click. */
const CLICK_SLOP = 4;
const NO_ERA_KEY = "no-era";

/** Whether a key press belongs to a text field, which keeps its own shortcuts. */
function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest("input, textarea, select, [contenteditable='true']") !== null
  );
}

type Gesture =
  | {
      kind: "pan";
      pointerId: number;
      x: number;
      y: number;
      view: View;
      scrollTop: number;
      /** Touch leaves vertical scrolling to the browser. */
      vertical: boolean;
      moved: boolean;
      eventId: string | null;
    }
  | {
      kind: "drag";
      pointerId: number;
      x: number;
      eventId: string;
      handle: DragHandle;
      original: Placement;
      moved: boolean;
    }
  | {
      /** An era's header or axis band: a drag moves the era, a click opens it. */
      kind: "era";
      pointerId: number;
      x: number;
      eraId: string;
      moved: boolean;
    }
  | { kind: "pinch"; distance: number; view: View; anchor: number };

interface DragPreview {
  eventId: string;
  placement: Placement;
  /** Where the pointer is, for the date tooltip. */
  clientX: number;
  clientY: number;
  /** The rows when the drag began, kept so the event stays in its lane. */
  rows: Row[];
}

interface EraDragPreview {
  eraId: string;
  shift: EraShift;
  /** Where the pointer is, for the range tooltip. */
  clientX: number;
  clientY: number;
  /** The rows when the drag began, kept so the events stay in their lanes. */
  rows: Row[];
}

/**
 * The timeline as a zoomable chart: events grouped into era sections, an
 * overview strip, search, and a detail card. With `editing`, events can be
 * added, moved, resized, edited, and deleted on the chart, with undo.
 */
export function TimelineChart({
  events,
  eras,
  config,
  projectSlug,
  editing,
  onEraOpen,
  onDraggingChange,
  eventToShow = null,
  ref,
}: TimelineChartProps) {
  const calendar = useMemo(() => chartCalendar(config), [config]);
  const textWidth = useTextWidth();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const wide = useMediaQuery("(min-width: 768px)");

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [storedView, setStoredView] = useState<View | null>(null);
  const [layout, setLayout] = useState<ChartLayout>("packed");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // The event just added, whose card opens in edit mode.
  const [newEventId, setNewEventId] = useState<string | null>(null);
  // The card's edit mode, while it is in it.
  const [cardEdit, setCardEdit] = useState<CardEditState | null>(null);
  const [query, setQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(-1);
  const [drag, setDrag] = useState<DragPreview | null>(null);
  const [eraDrag, setEraDrag] = useState<EraDragPreview | null>(null);
  const [panning, setPanning] = useState(false);
  /** How far a drag moves a date; null follows the zoom. */
  const [dragStep, setDragStep] = useState<SnapUnit | null>(null);
  const [fullWindow, setFullWindow] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const animation = useRef<number | null>(null);
  const pendingScrollTo = useRef<string | null>(null);

  // ---- Data -------------------------------------------------------------

  const placed = useMemo(() => {
    const list: { source: TimelineEvent; placement: Placement }[] = [];
    for (const event of events) {
      const placement = eventPlacement(event, calendar);
      if (placement) list.push({ source: event, placement });
    }
    return list.sort(
      (a, b) =>
        a.placement.start - b.placement.start ||
        a.source.sortOrder - b.source.sortOrder,
    );
  }, [events, calendar]);
  const unplacedCount = events.length - placed.length;

  const eraIds = useMemo(() => new Set(eras.map((era) => era.id)), [eras]);
  const eraOf = useCallback(
    (event: TimelineEvent): string | null => {
      const id = event.eraId ?? event.era?.id ?? null;
      return id && eraIds.has(id) ? id : null;
    },
    [eraIds],
  );

  /** The chart's events, with the one being dragged where it is dragged to. */
  const toChartEvent = useCallback(
    (source: TimelineEvent, placement: Placement): ChartEvent => ({
      id: source.id,
      name: source.name,
      placement,
      dateText: formatPlacement(placement, calendar),
      fade: placementFade(placement, calendar),
      significance: source.significance,
    }),
    [calendar],
  );
  /** Where an event shows while its era is dragged, as the move will save it. */
  const withEraDrag = (source: TimelineEvent, placement: Placement) => {
    if (!eraDrag || eraOf(source) !== eraDrag.eraId) return placement;
    const dates = shiftedEventDates(source, eraDrag.shift, calendar);
    return (dates && eventPlacement(dates, calendar)) ?? placement;
  };
  const shownEvents = placed.map(({ source, placement }) =>
    toChartEvent(
      source,
      drag?.eventId === source.id
        ? drag.placement
        : withEraDrag(source, placement),
    ),
  );
  const shownById = new Map(shownEvents.map((event) => [event.id, event]));
  const sourceById = new Map(events.map((event) => [event.id, event]));

  const sortedEras = useMemo(
    () => [...eras].sort((a, b) => a.startDate - b.startDate),
    [eras],
  );
  /** An era's bounds, moved while it is dragged. */
  const boundsOf = (era: Era) =>
    eraDrag?.eraId === era.id
      ? shiftedEraBounds(era, eraDrag.shift, calendar)
      : era;
  // Eras grow to contain their events, as the API grows them on save, so a
  // drag past an era's edge shows the growth while it happens.
  const sections: Section[] = sortedEras.map((era) => {
    const members = shownEvents.filter(
      (event) => eraOf(sourceById.get(event.id)!) === era.id,
    );
    return {
      key: era.id,
      era: {
        id: era.id,
        name: era.name,
        color: era.color || DEFAULT_ERA_COLOR,
        secret: era.secret,
        range: stretchedEraRange(
          boundsOf(era),
          members.map((event) => event.placement),
          calendar,
        ),
      },
      events: members,
    };
  });
  const withoutEra = shownEvents.filter(
    (event) => eraOf(sourceById.get(event.id)!) === null,
  );
  if (withoutEra.length > 0 || sections.length === 0) {
    sections.push({ key: NO_ERA_KEY, era: null, events: withoutEra });
  }
  const colorOf = (eventId: string) => {
    const eraId = eraOf(sourceById.get(eventId)!);
    return (
      sections.find((s) => s.era?.id === eraId)?.era?.color ?? DEFAULT_ERA_COLOR
    );
  };

  // ---- View -------------------------------------------------------------

  const contentRange: Range | null = useMemo(() => {
    const extents: Range[] = placed.map(({ placement }) => ({
      start: placement.start,
      end: placementEnd(placement, calendar),
    }));
    for (const era of eras) {
      extents.push(eraRange(era, calendar));
    }
    if (
      calendar.mode === "custom" &&
      config.timelineStart != null &&
      config.timelineEnd != null
    ) {
      extents.push(
        eraRange(
          { startDate: config.timelineStart, endDate: config.timelineEnd },
          calendar,
        ),
      );
    }
    if (extents.length === 0) return null;
    return {
      start: Math.min(...extents.map((e) => e.start)),
      end: Math.max(...extents.map((e) => e.end)),
    };
  }, [placed, eras, calendar, config.timelineStart, config.timelineEnd]);

  const [now] = useState(() => Date.now());
  const domain = useMemo(
    () =>
      timelineDomain(
        contentRange ? [contentRange] : [],
        calendar,
        calendar.mode === "custom" ? 0 : now,
      ),
    [contentRange, calendar, now],
  );
  const fitAll = useMemo(
    () => fitView(contentRange ?? domain, calendar),
    [contentRange, domain, calendar],
  );
  const view = clampView(storedView ?? fitAll, domain, calendar);
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  });

  const setView = useCallback(
    (next: View) => {
      if (animation.current) cancelAnimationFrame(animation.current);
      animation.current = null;
      setStoredView(clampView(next, domain, calendar));
    },
    [domain, calendar],
  );

  const animateTo = useCallback(
    (target: View) => {
      const goal = clampView(target, domain, calendar);
      if (animation.current) cancelAnimationFrame(animation.current);
      if (reducedMotion) {
        setStoredView(goal);
        return;
      }
      const from = viewRef.current;
      const began = performance.now();
      const step = (now: number) => {
        const progress = Math.min(1, (now - began) / 320);
        const eased = 1 - Math.pow(1 - progress, 3);
        setStoredView({
          start: from.start + (goal.start - from.start) * eased,
          end: from.end + (goal.end - from.end) * eased,
        });
        animation.current = progress < 1 ? requestAnimationFrame(step) : null;
      };
      animation.current = requestAnimationFrame(step);
    },
    [domain, calendar, reducedMotion],
  );

  useEffect(
    () => () => {
      if (animation.current) cancelAnimationFrame(animation.current);
    },
    [],
  );

  useLayoutEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const observer = new ResizeObserver(() => setWidth(chart.clientWidth));
    observer.observe(chart);
    setWidth(chart.clientWidth);
    return () => observer.disconnect();
  }, []);

  const chartWidth = width || 800;
  const span = view.end - view.start;
  const zoomBy = (factor: number) => {
    const middle = (view.start + view.end) / 2;
    animateTo(zoomAround(view, factor, middle));
  };
  const steps = dragSteps(calendar);
  const shownStep =
    dragStep && steps.includes(dragStep) ? dragStep : ("auto" as const);
  const stepNames = {
    ...STEP_NAMES,
    auto: `${STEP_NAMES[snapUnit(calendar, span, false)]} (auto)`,
  };
  /** Window edges in the toolbar, as exact as the ticks between them. */
  const edgeLabel = (value: number) =>
    dateLabel(
      calendar.mode === "standard"
        ? { value, written: null }
        : snapDate(value, snapUnit(calendar, span, false), calendar),
      calendar,
    );

  // ---- Layout -----------------------------------------------------------

  const boxOf = (event: ChartEvent) =>
    eventBox(
      event,
      textWidth(event.name, "label") + 8 + textWidth(event.dateText, "date"),
      view,
      chartWidth,
    );
  const live = buildRows({
    sections,
    collapsed,
    layout,
    boxOf,
    width: chartWidth,
  });
  // While dragging, rows stay as they were when the drag began.
  const frozenRows = drag?.rows ?? eraDrag?.rows ?? null;
  const rows = frozenRows ?? live.rows;
  const height = Math.max(
    live.height,
    frozenRows ? (rows.at(-1)?.y ?? 0) + 120 : 0,
  );
  const showList = layout === "rows" && wide;
  const ticks = axisTicks(view, chartWidth, calendar);

  // ---- Search and selection ---------------------------------------------

  const searchable = placed.map(({ source }) => ({
    id: source.id,
    matches: matchesQuery(
      {
        name: source.name,
        description: source.description,
        // The name an entity goes by at this event is searchable too.
        entityNames: source.entities.flatMap(({ entity }) =>
          entity.displayName
            ? [entity.name, entity.displayName]
            : [entity.name],
        ),
      },
      query,
    ),
  }));
  const searching = query.trim() !== "";
  const matches = searching ? searchable.filter((e) => e.matches) : [];
  const dimmed = new Set(
    searching ? searchable.filter((e) => !e.matches).map((e) => e.id) : [],
  );

  const showEvent = useCallback(
    (
      eventId: string | null,
      options?: { center?: boolean; scroll?: boolean },
    ) => {
      setSelectedId(eventId);
      if (!eventId) return;
      const event = placed.find(({ source }) => source.id === eventId);
      if (!event) return;
      const eraId = eraOf(event.source) ?? NO_ERA_KEY;
      setCollapsed((prev) => {
        if (!prev.has(eraId)) return prev;
        const next = new Set(prev);
        next.delete(eraId);
        return next;
      });
      if (options?.center) {
        const current = viewRef.current;
        const width = current.end - current.start;
        const { start, end } = event.placement;
        const middle = end === null ? start : (start + end) / 2;
        animateTo({ start: middle - width * 0.35, end: middle + width * 0.65 });
      }
      if (options?.scroll) pendingScrollTo.current = eventId;
    },
    [placed, eraOf, animateTo],
  );

  /** Runs `action`, asking first when the card has unsaved edits it would lose. */
  const unlessCardUnsaved = (action: () => void) => {
    if (!cardEdit?.dirty) {
      action();
      return;
    }
    const { discard } = cardEdit;
    void confirmDiscard().then((discarded) => {
      if (!discarded) return;
      discard();
      action();
    });
  };

  /** Opens an event's card, or closes the card with null. */
  const select = (
    eventId: string | null,
    options?: { center?: boolean; scroll?: boolean },
  ) => {
    if (eventId === selectedId) showEvent(eventId, options);
    else {
      unlessCardUnsaved(() => {
        setNewEventId(null);
        showEvent(eventId, options);
      });
    }
  };

  const selectRef = useRef(select);
  useEffect(() => {
    selectRef.current = select;
  });
  useEffect(() => {
    if (!eventToShow) return;
    selectRef.current(eventToShow.id, { center: true, scroll: true });
    rootRef.current?.scrollIntoView({ block: "start" });
  }, [eventToShow]);

  // Scrolls a selected event's row into view once the chart has laid it out.
  useEffect(() => {
    const eventId = pendingScrollTo.current;
    if (!eventId) return;
    const row = rows.find(
      (r) => r.kind === "events" && r.events.some((e) => e.id === eventId),
    );
    if (!row) return;
    pendingScrollTo.current = null;
    scrollerRef.current?.scrollTo({
      top: Math.max(row.y - 100, 0),
      behavior: reducedMotion ? "auto" : "smooth",
    });
  });

  const order = placed.map(({ source }) => source);
  const editedId = cardEdit ? selectedId : null;
  const selectedIndex = order.findIndex((event) => event.id === selectedId);
  // An event that someone else deletes keeps its card while the card has
  // unsaved edits, so that nothing typed is lost.
  const [lastSelected, setLastSelected] = useState<TimelineEvent | null>(null);
  const found = selectedIndex >= 0 ? order[selectedIndex]! : null;
  if (found && found !== lastSelected) setLastSelected(found);
  const selected =
    found ??
    (cardEdit?.dirty && lastSelected?.id === selectedId ? lastSelected : null);
  const neighbor = (offset: number) => {
    if (!found) return null;
    const event = order[selectedIndex + offset];
    return event ? { id: event.id, name: event.name } : null;
  };

  // ---- Editing ----------------------------------------------------------

  const addEventAt = (value: number, eraId: string | null) => {
    if (!editing) return;
    const unit = snapUnit(calendar, span, false, dragStep);
    unlessCardUnsaved(async () => {
      const created = await editing.create(
        placementOf(snapDate(value, unit, calendar), null),
        eraId,
      );
      if (created) {
        setSelectedId(created.id);
        setNewEventId(created.id);
      }
    });
  };

  const addEventInView = () => {
    const middle = (view.start + view.end) / 2;
    const section = selected
      ? (eraOf(selected) ?? null)
      : (sortedEras.find((era) => {
          const range = sections.find((s) => s.key === era.id)?.era?.range;
          return range && range.start <= middle && middle <= range.end;
        })?.id ?? null);
    addEventAt(middle, section);
  };
  useImperativeHandle(ref, () => ({ addEvent: addEventInView }));

  // Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) undo and redo chart changes, except
  // in text fields, which keep their own undo.
  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || isTextEntry(event.target))
        return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        editing.undo();
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault();
        editing.redo();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [editing]);

  // Esc cancels a drag wherever focus is: an era dragged by its axis band
  // never focuses the chart.
  const dragging = drag !== null || eraDrag !== null;
  useEffect(() => {
    if (!dragging || !onDraggingChange) return;
    onDraggingChange(true);
    return () => onDraggingChange(false);
  }, [dragging, onDraggingChange]);
  const cancelDrag = useCallback(() => {
    gesture.current = null;
    setDrag(null);
    setEraDrag(null);
    setPanning(false);
  }, []);
  useEffect(() => {
    if (!dragging) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      cancelDrag();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [dragging, cancelDrag]);

  // ---- Pointer input ----------------------------------------------------

  const localX = (clientX: number) =>
    clientX - (chartRef.current?.getBoundingClientRect().left ?? 0);

  /**
   * Starts an era gesture when an editor presses an era's header or axis
   * band, including the era's name. Returns whether it started one.
   */
  const beginEraGesture = (event: React.PointerEvent<HTMLElement>) => {
    if (!editing) return false;
    const eraId = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-era-handle]",
    )?.dataset.eraHandle;
    if (!eraId) return false;
    gesture.current = {
      kind: "era",
      pointerId: event.pointerId,
      x: event.clientX,
      eraId,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    return true;
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const target = event.target as HTMLElement;
    const control = target.closest("button, input, a");
    if (control && !control.matches("[data-era-name]")) return;
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });

    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = {
        kind: "pinch",
        distance: Math.abs(a!.x - b!.x) || 1,
        view,
        anchor: valueAt(localX((a!.x + b!.x) / 2), view, chartWidth),
      };
      setDrag(null);
      setEraDrag(null);
      return;
    }
    if (beginEraGesture(event)) return;

    const eventId =
      target.closest<HTMLElement>("[data-event-id]")?.dataset.eventId ?? null;
    const handle = target.closest<HTMLElement>("[data-handle]")?.dataset
      .handle as DragHandle | undefined;
    const placement = eventId
      ? placed.find(({ source }) => source.id === eventId)?.placement
      : undefined;
    // The event open in the card's form keeps its dates while it is edited.
    if (editing && eventId && handle && placement && eventId !== editedId) {
      gesture.current = {
        kind: "drag",
        pointerId: event.pointerId,
        x: event.clientX,
        eventId,
        handle,
        original: placement,
        moved: false,
      };
    } else {
      gesture.current = {
        kind: "pan",
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        view,
        scrollTop: scrollerRef.current?.scrollTop ?? 0,
        vertical: event.pointerType !== "touch",
        moved: false,
        eventId,
      };
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pointers.current.has(event.pointerId)) {
      pointers.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
    }
    const current = gesture.current;
    if (!current) return;

    if (current.kind === "pinch") {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const factor = current.distance / (Math.abs(a!.x - b!.x) || 1);
      setView(zoomAround(current.view, factor, current.anchor));
      return;
    }
    if (event.pointerId !== current.pointerId) return;

    const dx = event.clientX - current.x;
    if (current.kind === "pan") {
      const dy = event.clientY - current.y;
      if (
        !current.moved &&
        Math.hypot(dx, current.vertical ? dy : 0) <= CLICK_SLOP
      ) {
        return;
      }
      if (!current.moved) setPanning(true);
      current.moved = true;
      const viewSpan = current.view.end - current.view.start;
      setView(panBy(current.view, (-dx / chartWidth) * viewSpan));
      if (current.vertical && scrollerRef.current) {
        scrollerRef.current.scrollTop = current.scrollTop - dy;
      }
      return;
    }

    if (!current.moved && Math.abs(dx) <= CLICK_SLOP) return;
    current.moved = true;
    const distance = (dx / chartWidth) * span;
    const unit = snapUnit(calendar, span, event.altKey, dragStep);
    if (current.kind === "era") {
      setPanning(true);
      setEraDrag((prev) => ({
        eraId: current.eraId,
        shift: eraShiftFor(distance, unit, calendar),
        clientX: event.clientX,
        clientY: event.clientY,
        rows: prev?.rows ?? live.rows,
      }));
      return;
    }
    setDrag((prev) => ({
      eventId: current.eventId,
      placement: dragPlacement(
        current.original,
        current.handle,
        distance,
        unit,
        calendar,
      ),
      clientX: event.clientX,
      clientY: event.clientY,
      rows: prev?.rows ?? live.rows,
    }));
  };

  const finishGesture = (event: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    const current = gesture.current;
    if (!current) return;
    if (current.kind === "pinch") {
      if (pointers.current.size < 2) gesture.current = null;
      return;
    }
    if (event.pointerId !== current.pointerId) return;
    gesture.current = null;
    setPanning(false);
    const released = event.type === "pointerup";

    if (current.kind === "pan") {
      if (!current.moved && released) select(current.eventId);
      return;
    }

    if (current.kind === "era") {
      // A press without movement opens the era; a release saves the move.
      const preview = eraDrag;
      setEraDrag(null);
      if (!current.moved) {
        if (released) onEraOpen?.(current.eraId);
        return;
      }
      if (released && editing && preview && preview.shift.amount !== 0) {
        editing.shiftEra(current.eraId, preview.shift);
      }
      return;
    }

    // A drag: a press without movement opens the event; a release saves.
    const preview = drag;
    setDrag(null);
    if (!current.moved) {
      if (released) select(current.eventId);
      return;
    }
    if (
      released &&
      editing &&
      preview &&
      !samePlacement(preview.placement, current.original)
    ) {
      editing.update(
        current.eventId,
        placementPatch(preview.placement, calendar, current.original),
      );
    }
  };

  const handleDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!editing) return;
    const target = event.target as HTMLElement;
    if (target.closest("[data-event-id], [data-era-handle], button, input, a"))
      return;
    const chart = chartRef.current;
    if (!chart) return;
    const rect = chart.getBoundingClientRect();
    const y = event.clientY - rect.top;
    const row = rows.find((r) => y >= r.y && y < r.y + r.height + 6);
    if (!row) return;
    const value = valueAt(event.clientX - rect.left, view, chartWidth);
    addEventAt(value, row.section.era?.id ?? null);
  };

  // Ctrl or ⌘ with the wheel (or a trackpad pinch) zooms around the pointer;
  // Shift with the wheel, or a sideways wheel, moves through time. Other
  // wheel movement scrolls the rows. React's wheel listener is passive, so
  // the chart listens itself to prevent the page from zooming or scrolling.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const onWheel = (event: WheelEvent) => {
      const chart = chartRef.current;
      if (!chart) return;
      const rect = chart.getBoundingClientRect();
      if (event.clientX < rect.left) return;
      const scale = event.deltaMode === 1 ? 16 : 1;
      const dx = event.deltaX * scale;
      const dy = event.deltaY * scale;
      const current = viewRef.current;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const anchor = valueAt(event.clientX - rect.left, current, rect.width);
        setView(zoomAround(current, Math.exp(dy * 0.0025), anchor));
      } else if (event.shiftKey || Math.abs(dx) > Math.abs(dy)) {
        event.preventDefault();
        const along = event.shiftKey && !dx ? dy : dx;
        setView(
          panBy(current, (along / rect.width) * (current.end - current.start)),
        );
      }
    };
    scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", onWheel);
  }, [setView]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isTextEntry(event.target)) return;
    const middle = (view.start + view.end) / 2;
    switch (event.key) {
      case "+":
      case "=":
        animateTo(zoomAround(view, 0.7, middle));
        break;
      case "-":
      case "_":
        animateTo(zoomAround(view, 1.5, middle));
        break;
      case "ArrowLeft":
        setView(panBy(view, -span * 0.1));
        break;
      case "ArrowRight":
        setView(panBy(view, span * 0.1));
        break;
      case "ArrowUp":
        scrollerRef.current?.scrollBy({ top: -40 });
        break;
      case "ArrowDown":
        scrollerRef.current?.scrollBy({ top: 40 });
        break;
      case "0":
        animateTo(fitAll);
        break;
      case "Escape":
        if (!event.defaultPrevented && !runEscape()) return;
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  /** Undoes the innermost of a drag, the open card, and full window. */
  const runEscape = (): EscapeAction | null => {
    const action = escapeAction({
      dragging,
      cardOpen: !!selected,
      fullWindow,
    });
    if (action === "cancel-drag") {
      cancelDrag();
    } else if (action === "close-card") {
      select(null);
    } else if (action === "exit-full-window") {
      setFullWindow(false);
    }
    return action;
  };

  // The chart's own key handler covers Escape while the chart has focus;
  // this covers the toolbar, the card, and focus left on the page.
  useFullWindow(rootRef, fullWindow, (event) => {
    if (runEscape()) event.preventDefault();
  });

  // ---- Rendering --------------------------------------------------------

  const toggleSection = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const allCollapsed = sections.every((s) => collapsed.has(s.key));

  const sectionMeta = (section: Section) => {
    const count = `${section.events.length} ${section.events.length === 1 ? "event" : "events"}`;
    if (!section.era) return count;
    // Era bounds read as eras are written elsewhere: whole years as years. A
    // bound that grew to hold its events is no longer the one written.
    const era = sortedEras.find(({ id }) => id === section.era!.id)!;
    const bounds = boundsOf(era);
    const drawn = eraRange(bounds, calendar);
    const { start, end } = section.era.range;
    const grown = (value: number) =>
      formatEraBound(
        calendar.mode === "custom" ? value : valueToEraYear(value),
        config,
      );
    const from =
      start === drawn.start
        ? formatEraBound(bounds.startDate, config, bounds.startWritten)
        : grown(start);
    const to =
      end === drawn.end
        ? formatEraBound(bounds.endDate, config, bounds.endWritten)
        : grown(end);
    return `${from} to ${to} · ${count}`;
  };
  const zoomToSection = (section: Section) => {
    const range =
      section.era?.range ??
      (section.events.length > 0
        ? {
            start: Math.min(...section.events.map((e) => e.placement.start)),
            end: Math.max(
              ...section.events.map(
                (e) => e.placement.end ?? e.placement.start,
              ),
            ),
          }
        : null);
    if (range) animateTo(fitView(range, calendar));
  };
  const sectionTitle = (section: Section) =>
    section.era?.name ?? (eras.length > 0 ? "Outside any era" : "Events");
  const eraOpener = (section: Section) => {
    const eraId = section.era?.id;
    return onEraOpen && eraId ? () => onEraOpen(eraId) : undefined;
  };

  const dragged = drag ? shownById.get(drag.eventId) : undefined;
  const draggedEra = eraDrag
    ? eras.find((era) => era.id === eraDrag.eraId)
    : undefined;

  return (
    <div
      ref={rootRef}
      data-slot="timeline-chart"
      data-full-window={fullWindow || undefined}
      className={cn(
        "flex flex-col overflow-hidden bg-background",
        fullWindow
          ? "fixed inset-0 z-50 h-dvh"
          : "h-[min(78dvh,860px)] min-h-[480px] rounded-xl border",
      )}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2.5 sm:px-4">
        <div className="relative min-w-0 flex-1 basis-40 sm:max-w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            placeholder="Find an event or character"
            aria-label="Find an event or character"
            className="h-8 pl-8 text-sm"
            onChange={(e) => {
              setQuery(e.target.value);
              setMatchIndex(-1);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || matches.length === 0) return;
              e.preventDefault();
              const next =
                (matchIndex + (e.shiftKey ? -1 : 1) + matches.length) %
                matches.length;
              setMatchIndex(next);
              select(matches[next]!.id, { center: true, scroll: true });
            }}
          />
        </div>
        <span
          aria-live="polite"
          className="min-w-16 font-mono text-xs text-muted-foreground"
        >
          {searching &&
            (matchIndex >= 0 && matches.length > 0
              ? `${matchIndex + 1} of ${matches.length}`
              : `${matches.length} ${matches.length === 1 ? "match" : "matches"}`)}
        </span>
        <div
          role="group"
          aria-label="Layout"
          className="flex rounded-lg border p-0.5"
        >
          {(["packed", "rows"] as const).map((value) => (
            <Button
              key={value}
              size="xs"
              variant={layout === value ? "secondary" : "ghost"}
              aria-pressed={layout === value}
              title={
                value === "packed"
                  ? "Events share rows when they don't overlap"
                  : "One row per event, with a list"
              }
              onClick={() => setLayout(value)}
            >
              {value === "packed" ? "Packed" : "Rows"}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="outline"
            aria-label="Zoom out"
            title="Zoom out (−)"
            onClick={() => zoomBy(1.5)}
          >
            <Minus />
          </Button>
          <span className="hidden min-w-36 text-center font-mono text-xs text-muted-foreground tabular-nums lg:inline">
            {edgeLabel(view.start)} to {edgeLabel(view.end)}
          </span>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label="Zoom in"
            title="Zoom in (+)"
            onClick={() => zoomBy(0.7)}
          >
            <Plus />
          </Button>
          <Button
            size="sm"
            variant="outline"
            title="Show everything (0)"
            onClick={() => animateTo(fitAll)}
          >
            <Maximize2 />
            Fit all
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="hidden sm:inline-flex"
            onClick={() =>
              setCollapsed(
                allCollapsed ? new Set() : new Set(sections.map((s) => s.key)),
              )
            }
          >
            {allCollapsed ? "Expand all" : "Collapse all"}
          </Button>
        </div>
        {editing && (
          <Select
            items={stepNames}
            value={shownStep}
            onValueChange={(value) =>
              setDragStep(steps.find((step) => step === value) ?? null)
            }
          >
            <SelectTrigger size="sm" aria-label="Drag by">
              <span className="text-muted-foreground">Drag by</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(["auto", ...steps] as const).map((step) => (
                <SelectItem key={step} value={step}>
                  {stepNames[step]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="ml-auto flex items-center gap-1">
          {editing && fullWindow && (
            <Button
              size="sm"
              title="Add an event in the middle of the view"
              onClick={addEventInView}
            >
              <Plus />
              New event
            </Button>
          )}
          {editing && (
            <>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Undo"
                title="Undo (Ctrl+Z)"
                disabled={!editing.canUndo}
                onClick={editing.undo}
              >
                <Undo2 />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Redo"
                title="Redo (Ctrl+Shift+Z)"
                disabled={!editing.canRedo}
                onClick={editing.redo}
              >
                <Redo2 />
              </Button>
            </>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={fullWindow ? "Exit full window" : "Full window"}
            title={fullWindow ? "Exit full window (Esc)" : "Full window"}
            onClick={() => setFullWindow((on) => !on)}
          >
            {fullWindow ? <Minimize /> : <Maximize />}
          </Button>
        </div>
      </div>

      {/* Overview */}
      <div className="border-b px-3 py-2.5 sm:px-4">
        <OverviewStrip
          domain={domain}
          view={view}
          calendar={calendar}
          eras={sections.flatMap((s) => (s.era ? [s.era] : []))}
          events={shownEvents.map((e) => ({
            id: e.id,
            start: e.placement.start,
            significance: e.significance,
          }))}
          onViewChange={setView}
        />
      </div>

      {/* Chart */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollerRef}
          className="absolute inset-0 overflow-x-hidden overflow-y-auto overscroll-contain"
        >
          <div
            className="sticky top-0 z-10 grid border-b bg-background"
            style={{
              gridTemplateColumns: `${showList ? LIST_WIDTH : 0}px minmax(0,1fr)`,
            }}
          >
            <div
              className={cn(
                "flex items-end overflow-hidden border-r pb-2 pl-4 eyebrow text-muted-foreground",
                !showList && "invisible",
              )}
            >
              Events
            </div>
            <Axis
              ticks={ticks}
              sections={sections}
              view={view}
              width={chartWidth}
              editable={!!editing}
              onPointerDown={(event) => {
                if (event.button !== 0 && event.pointerType === "mouse") return;
                beginEraGesture(event);
              }}
              onPointerMove={handlePointerMove}
              onPointerEnd={finishGesture}
            />
          </div>
          <div
            className="grid"
            style={{
              gridTemplateColumns: `${showList ? LIST_WIDTH : 0}px minmax(0,1fr)`,
            }}
          >
            <div
              className="relative overflow-hidden border-r"
              style={{ height }}
            >
              {showList &&
                rows.map((row) => (
                  <ListRow
                    key={`${row.section.key}-${row.kind}-${row.y}`}
                    row={row}
                    collapsed={collapsed.has(row.section.key)}
                    title={sectionTitle(row.section)}
                    onOpenEra={eraOpener(row.section)}
                    selectedId={selectedId}
                    dimmed={dimmed}
                    onToggle={() => toggleSection(row.section.key)}
                    onSelect={(id) => select(id, { center: true })}
                  />
                ))}
            </div>
            <div
              ref={chartRef}
              tabIndex={0}
              aria-label="Timeline chart. Use plus and minus to zoom, and the arrow keys to move."
              className={cn(
                "relative touch-pan-y overflow-hidden outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                panning ? "cursor-grabbing" : "cursor-grab",
              )}
              style={{ height }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishGesture}
              onPointerCancel={finishGesture}
              onDoubleClick={handleDoubleClick}
              onKeyDown={handleKeyDown}
            >
              {sections.map(
                (section) =>
                  section.era && (
                    <div
                      key={section.key}
                      aria-hidden
                      className="pointer-events-none absolute inset-y-0 border-l"
                      style={{
                        left: xOf(section.era.range.start, view, chartWidth),
                        width: Math.max(
                          xOf(section.era.range.end, view, chartWidth) -
                            xOf(section.era.range.start, view, chartWidth),
                          0,
                        ),
                        borderColor: `color-mix(in oklch, ${section.era.color} 45%, transparent)`,
                        backgroundColor: `color-mix(in oklch, ${section.era.color} 6%, transparent)`,
                      }}
                    />
                  ),
              )}
              {ticks.map((tick) => (
                <div
                  key={tick.value}
                  aria-hidden
                  className={cn(
                    "pointer-events-none absolute inset-y-0 border-l",
                    tick.zero
                      ? "border-dashed border-signal"
                      : "border-border/50",
                  )}
                  style={{ left: xOf(tick.value, view, chartWidth) }}
                />
              ))}
              {rows.map((row) => (
                <ChartRow
                  key={`${row.section.key}-${row.kind}-${row.y}`}
                  row={row}
                  title={sectionTitle(row.section)}
                  onOpenEra={eraOpener(row.section)}
                  meta={sectionMeta(
                    // Rows are kept while dragging; the era's range is live.
                    sections.find((s) => s.key === row.section.key) ??
                      row.section,
                  )}
                  collapsed={collapsed.has(row.section.key)}
                  showTitle={!showList}
                  editable={!!editing}
                  view={view}
                  width={chartWidth}
                  onToggle={() => toggleSection(row.section.key)}
                  onZoom={() => zoomToSection(row.section)}
                  onSelect={(id) => select(id)}
                  dimmed={dimmed}
                  colorOf={colorOf}
                />
              ))}
              {rows.map(
                (row) =>
                  row.kind === "events" &&
                  row.events.map((frozen) => {
                    const event = shownById.get(frozen.id);
                    if (!event) return null;
                    const box = boxOf(event);
                    if (box.x2 < -40 || box.x1 > chartWidth + 40) return null;
                    return (
                      <ChartEventItem
                        key={event.id}
                        event={event}
                        box={box}
                        top={row.y}
                        color={colorOf(event.id)}
                        selected={event.id === selectedId}
                        dimmed={dimmed.has(event.id)}
                        editable={!!editing && event.id !== editedId}
                        onOpen={(id) => select(id)}
                      />
                    );
                  }),
              )}
            </div>
          </div>
        </div>

        {selected && (
          <EventCard
            key={selected.id}
            event={selected}
            placement={
              shownById.get(selected.id)?.placement ??
              eventPlacement(selected, calendar)
            }
            calendar={calendar}
            eras={sortedEras}
            projectSlug={projectSlug}
            previous={neighbor(-1)}
            next={neighbor(1)}
            onSelect={(id) => select(id, { center: true, scroll: true })}
            onClose={() => select(null)}
            editing={
              editing && {
                draftKey: sectionDraftKey(
                  editing.projectId,
                  selected.id,
                  "timeline-card",
                ),
                save: (update) => editing.save(selected.id, update),
                remove: () => {
                  setSelectedId(null);
                  editing.remove(selected.id);
                },
                startInEditMode: newEventId === selected.id,
                onEditStateChange: setCardEdit,
              }
            }
          />
        )}

        {drag && dragged && (
          <DragTooltip x={drag.clientX} y={drag.clientY}>
            {dragged.dateText}
          </DragTooltip>
        )}

        {eraDrag && draggedEra && (
          <DragTooltip x={eraDrag.clientX} y={eraDrag.clientY}>
            <div>{formatEraRange(boundsOf(draggedEra), config)}</div>
            <div className="text-muted-foreground">
              {eraShiftLabel(eraDrag.shift)}
            </div>
          </DragTooltip>
        )}

        {editing?.notice && (
          <Notice
            key={editing.notice.id}
            notice={editing.notice}
            onDismiss={editing.dismissNotice}
          />
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-3 py-2 text-xs text-muted-foreground sm:px-4">
        <span>
          <Kbd>Ctrl</Kbd>/<Kbd>⌘</Kbd> + scroll or pinch to zoom
        </span>
        <span>
          Drag or <Kbd>Shift</Kbd> + scroll to move
        </span>
        {editing && (
          <span className="hidden sm:inline">
            Double-click to add an event, drag an era&apos;s header to move it,
            hold <Kbd>Alt</Kbd> for finer steps, <Kbd>Ctrl</Kbd> + <Kbd>Z</Kbd>{" "}
            to undo
          </span>
        )}
        {unplacedCount > 0 && (
          <span>
            {unplacedCount} {unplacedCount === 1 ? "event has" : "events have"}{" "}
            no date on this calendar
          </span>
        )}
        <Legend />
      </div>
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border bg-card px-1 font-mono text-[11px] text-foreground">
      {children}
    </kbd>
  );
}

function Legend() {
  const item = (label: string, className: string) => (
    <span className="flex items-center gap-1.5">
      <i
        className={cn(
          "inline-block size-2.5 rotate-45 rounded-[1px] border-2 border-muted-foreground",
          className,
        )}
      />
      {label}
    </span>
  );
  return (
    <span className="ml-auto hidden items-center gap-3 md:flex">
      {item("Moderate", "")}
      {item("Major", "bg-muted-foreground")}
      {item(
        "Critical",
        "bg-muted-foreground shadow-[0_0_0_2px_color-mix(in_oklch,var(--muted-foreground)_30%,transparent)]",
      )}
    </span>
  );
}

/**
 * The time axis with a band per era. An editor can drag a band to move its
 * era; the axis holds the pointer for the whole drag, since a band can scroll
 * out of view and unmount while it moves.
 */
function Axis({
  ticks,
  sections,
  view,
  width,
  editable,
  onPointerDown,
  onPointerMove,
  onPointerEnd,
}: {
  ticks: ReturnType<typeof axisTicks>;
  sections: Section[];
  view: View;
  width: number;
  editable: boolean;
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerEnd: (event: React.PointerEvent<HTMLDivElement>) => void;
}) {
  return (
    <div
      className="relative h-[54px] overflow-hidden select-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    >
      {sections.map((section) => {
        if (!section.era) return null;
        const a = xOf(section.era.range.start, view, width);
        const b = xOf(section.era.range.end, view, width);
        if (b < 0 || a > width) return null;
        const left = Math.max(a, 0);
        return (
          <div
            key={section.key}
            data-era-handle={editable ? section.era.id : undefined}
            title={
              editable
                ? `Drag to move ${section.era.name} and its events`
                : undefined
            }
            className={cn(
              "absolute top-0 h-[22px] overflow-hidden border-l",
              editable &&
                "cursor-grab touch-pan-y hover:brightness-110 active:cursor-grabbing",
            )}
            style={{
              left,
              width: Math.max(Math.min(b, width) - left, 0),
              borderColor: section.era.color,
              backgroundColor: `color-mix(in oklch, ${section.era.color} 16%, transparent)`,
            }}
          >
            <span
              className="flex items-center gap-1 truncate px-2 py-1 font-mono text-[11px] font-semibold tracking-wide uppercase"
              style={{ color: section.era.color }}
            >
              <span className="truncate">{section.era.name}</span>
              {section.era.secret && (
                <span title="Secret" className="inline-flex shrink-0">
                  <Lock aria-hidden className="size-3" />
                  <span className="sr-only">(secret)</span>
                </span>
              )}
            </span>
          </div>
        );
      })}
      {ticks.map((tick) => (
        <div
          key={tick.value}
          className={cn(
            "absolute top-[26px] bottom-0 border-l pl-1.5 font-mono text-[11px] whitespace-nowrap tabular-nums",
            tick.zero
              ? "border-dashed border-signal text-foreground"
              : "text-muted-foreground",
          )}
          style={{ left: xOf(tick.value, view, width) }}
        >
          {tick.label}
        </div>
      ))}
    </div>
  );
}

function SectionToggle({
  collapsed,
  title,
  onToggle,
}: {
  collapsed: boolean;
  title: string;
  onToggle: () => void;
}) {
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-expanded={!collapsed}
      aria-label={`${collapsed ? "Expand" : "Collapse"} ${title}`}
      onClick={onToggle}
    >
      <ChevronDown
        className={cn(
          "transition-transform motion-reduce:transition-none",
          collapsed && "-rotate-90",
        )}
      />
    </Button>
  );
}

/**
 * A section's color and name; the name opens the era when `onOpenEra` is
 * given. On a draggable header the chart's era gesture opens the era for a
 * pointer click, so the button itself answers only the keyboard.
 */
function SectionName({
  color,
  title,
  onOpenEra,
  draggable = false,
}: {
  color: string;
  title: string;
  onOpenEra?: () => void;
  draggable?: boolean;
}) {
  const className = "min-w-0 truncate font-display text-[13.5px] font-semibold";
  return (
    <>
      <span
        className="size-2.5 shrink-0 rounded-[3px]"
        style={{ backgroundColor: color }}
      />
      {onOpenEra ? (
        <button
          type="button"
          title={`Edit ${title}`}
          data-era-name={draggable || undefined}
          onClick={(event) => {
            // A keyboard press has no click count (detail 0).
            if (!draggable || event.detail === 0) onOpenEra();
          }}
          className={cn(
            className,
            "hover:underline hover:underline-offset-4",
            draggable && "cursor-pointer",
          )}
        >
          {title}
        </button>
      ) : (
        <span className={className}>{title}</span>
      )}
    </>
  );
}

/** A row's backdrop in the chart: section headers, collapsed dots, and notes. */
function ChartRow({
  row,
  title,
  onOpenEra,
  meta,
  collapsed,
  showTitle,
  editable,
  view,
  width,
  onToggle,
  onZoom,
  onSelect,
  dimmed,
  colorOf,
}: {
  row: Row;
  title: string;
  onOpenEra?: () => void;
  meta: string;
  collapsed: boolean;
  showTitle: boolean;
  editable: boolean;
  view: View;
  width: number;
  onToggle: () => void;
  onZoom: () => void;
  onSelect: (eventId: string) => void;
  dimmed: Set<string>;
  colorOf: (eventId: string) => string;
}) {
  const style = { top: row.y, height: row.height };
  const color = row.section.era?.color ?? DEFAULT_ERA_COLOR;
  switch (row.kind) {
    case "header": {
      // An editor drags an era's header to move the era and its events.
      const era = editable ? row.section.era : null;
      return (
        <div
          data-era-handle={era?.id}
          title={era ? `Drag to move ${era.name} and its events` : undefined}
          className={cn(
            "absolute inset-x-0 flex items-center gap-2.5 border-t bg-background/80 px-3 backdrop-blur-sm",
            era && "cursor-grab pl-1 active:cursor-grabbing",
          )}
          style={style}
        >
          {era && (
            <GripVertical
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          )}
          {showTitle && (
            <>
              <SectionToggle
                collapsed={collapsed}
                title={title}
                onToggle={onToggle}
              />
              <SectionName
                color={color}
                title={title}
                onOpenEra={onOpenEra}
                draggable={!!era}
              />
            </>
          )}
          <span className="hidden font-mono text-[11.5px] whitespace-nowrap text-muted-foreground sm:inline">
            {meta}
          </span>
          <Button
            size="xs"
            variant="outline"
            className="ml-auto shrink-0"
            onClick={onZoom}
          >
            Zoom to era
          </Button>
        </div>
      );
    }
    case "collapsed":
      return (
        <>
          {row.section.events.map((event) => {
            const x = xOf(event.placement.start, view, width);
            if (x < -10 || x > width + 10) return null;
            return (
              <button
                key={event.id}
                type="button"
                title={`${event.name}, ${event.dateText}`}
                aria-label={`${event.name}, ${event.dateText}`}
                onClick={() => onSelect(event.id)}
                className={cn(
                  "absolute size-2.5 -translate-x-1/2 rounded-full border-2 border-background",
                  event.significance === "critical" && "size-3",
                  dimmed.has(event.id) && "opacity-25",
                )}
                style={{
                  left: x,
                  top: row.y + row.height / 2 - 5,
                  backgroundColor: colorOf(event.id),
                }}
              />
            );
          })}
        </>
      );
    case "empty":
      return (
        <p
          className="absolute inset-x-0 flex items-center pl-12 font-mono text-[11.5px] text-muted-foreground"
          style={style}
        >
          No events yet.{editable && " Double-click here to add one."}
        </p>
      );
    case "offscreen": {
      const count = row.section.events.length;
      const where =
        row.side === "both"
          ? ""
          : row.side === "earlier"
            ? " earlier"
            : " later";
      return (
        <p
          className="absolute inset-x-0 flex items-center pl-12 font-mono text-[11.5px] text-muted-foreground"
          style={style}
        >
          {count} {count === 1 ? "event" : "events"}
          {where}, outside this view
        </p>
      );
    }
    case "events":
      return null;
  }
}

/** A row of the event list beside the chart, in the Rows layout. */
function ListRow({
  row,
  collapsed,
  title,
  onOpenEra,
  selectedId,
  dimmed,
  onToggle,
  onSelect,
}: {
  row: Row;
  collapsed: boolean;
  title: string;
  onOpenEra?: () => void;
  selectedId: string | null;
  dimmed: Set<string>;
  onToggle: () => void;
  onSelect: (eventId: string) => void;
}) {
  const style = { top: row.y, height: row.height };
  if (row.kind === "header") {
    const color = row.section.era?.color ?? DEFAULT_ERA_COLOR;
    return (
      <div
        className="absolute inset-x-0 flex items-center gap-2.5 border-t px-3"
        style={style}
      >
        <SectionToggle
          collapsed={collapsed}
          title={title}
          onToggle={onToggle}
        />
        <SectionName color={color} title={title} onOpenEra={onOpenEra} />
      </div>
    );
  }
  if (row.kind !== "events") return null;
  const event = row.events[0]!;
  return (
    <button
      type="button"
      onClick={() => onSelect(event.id)}
      className={cn(
        "absolute inset-x-0 flex items-center gap-2 pr-3 pl-12 text-left hover:bg-muted",
        event.id === selectedId && "bg-signal/15",
        dimmed.has(event.id) && "opacity-25",
      )}
      style={style}
    >
      <span className="min-w-0 flex-1 truncate text-[13px]">{event.name}</span>
      <span className="font-mono text-[11px] whitespace-nowrap text-muted-foreground">
        {event.dateText}
      </span>
    </button>
  );
}

/**
 * The label that follows the pointer during a drag. It is measured after
 * each render and placed inside the viewport (see dragTooltipPosition), and
 * stays hidden until then so it never shows at the wrong place.
 */
function DragTooltip({
  x,
  y,
  children,
}: {
  x: number;
  y: number;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const { left, top } = dragTooltipPosition(
      { x, y },
      { width: element.offsetWidth, height: element.offsetHeight },
      {
        width: document.documentElement.clientWidth,
        height: document.documentElement.clientHeight,
      },
    );
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
    element.style.visibility = "visible";
  });
  return (
    <div
      ref={ref}
      role="status"
      className="pointer-events-none invisible fixed top-0 left-0 z-50 rounded-md border bg-popover px-2 py-1 font-mono text-xs whitespace-nowrap text-popover-foreground shadow-md"
    >
      {children}
    </div>
  );
}

function Notice({
  notice,
  onDismiss,
}: {
  notice: NonNullable<TimelineEditing["notice"]>;
  onDismiss: () => void;
}) {
  useEffect(() => {
    if (notice.lasting) return;
    const timer = setTimeout(onDismiss, 6000);
    return () => clearTimeout(timer);
  }, [notice.lasting, onDismiss]);
  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      className={cn(
        "absolute bottom-3 left-4 z-30 flex max-w-[calc(100%-2rem)] items-center gap-3 rounded-lg border bg-popover px-3 py-2 text-sm shadow-lg",
        notice.tone === "error" && "border-destructive/40 text-destructive",
      )}
    >
      <span>{notice.message}</span>
      {notice.action && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            notice.action!.run();
            onDismiss();
          }}
        >
          {notice.action.label}
        </Button>
      )}
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Dismiss"
        onClick={onDismiss}
      >
        <X />
      </Button>
    </div>
  );
}
