"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Lock, Trash2, X } from "lucide-react";
import type { Era, Significance, TimelineEvent } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { DatePicker } from "@loreum/ui/date-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { cn } from "@/lib/utils";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { InlineReferences } from "@/components/references/inline-references";
import {
  SectionEditButton,
  useSectionEdit,
  type SectionEdit,
} from "@/components/workspace/section-edit";
import { confirmDiscard } from "@/lib/unsaved-changes";
import { DEFAULT_ERA_COLOR, SIGNIFICANCE_LABELS } from "@/lib/timeline-style";
import {
  durationLabel,
  formatPlacement,
  formatPosition,
  fromSidedValue,
  hasBeforeZeroLabels,
  placementPatch,
  toSidedValue,
  withKind,
  zeroSideLabel,
  type ChartCalendar,
  type Placement,
  type ZeroSide,
} from "@/lib/timeline-chart/calendar";
import { samePlacement } from "@/lib/timeline-chart/drag";
import { formatIsoDate, parseIsoDate } from "@/lib/timeline-dates";
import type { EventUpdate } from "./use-timeline-editor";

interface Neighbor {
  id: string;
  name: string;
}

/** The card's edit mode, as the chart needs it while the card is editing. */
export interface CardEditState {
  /** True while the form differs from the values it opened with. */
  dirty: boolean;
  /** Leaves edit mode without saving. */
  discard: () => void;
}

export interface EventCardProps {
  event: TimelineEvent;
  placement: Placement | null;
  calendar: ChartCalendar;
  eras: Era[];
  projectSlug: string;
  previous: Neighbor | null;
  next: Neighbor | null;
  onSelect: (eventId: string) => void;
  onClose: () => void;
  /** Present when the user can edit the world; the card then has an Edit button. */
  editing?: {
    /** Keys the card's unsaved edits; from sectionDraftKey. */
    draftKey: string;
    /** Saves the changed fields as one update; rejects when the save fails. */
    save: (update: EventUpdate) => Promise<void>;
    remove: () => void;
    /** Opens the card in edit mode with the name selected, for a new event. */
    startInEditMode: boolean;
    /** Receives the edit mode while the card is in it, and null when it ends. */
    onEditStateChange: (state: CardEditState | null) => void;
  };
}

/** The event's details, with Edit, Cancel, and Save when the world can be edited. */
export function EventCard({
  event,
  placement,
  calendar,
  eras,
  projectSlug,
  previous,
  next,
  onSelect,
  onClose,
  editing,
}: EventCardProps) {
  const details = (actions?: React.ReactNode) => (
    <EventDetails
      event={event}
      placement={placement}
      calendar={calendar}
      eras={eras}
      projectSlug={projectSlug}
      actions={actions}
      onClose={onClose}
    />
  );

  return (
    <aside
      aria-label="Event details"
      className="absolute inset-x-4 bottom-3 z-20 flex h-[62%] flex-col overflow-hidden rounded-xl border bg-card shadow-xl sm:inset-x-auto sm:inset-y-3 sm:right-4 sm:h-auto sm:w-[360px]"
    >
      {editing ? (
        <EditableEvent
          event={event}
          placement={placement}
          calendar={calendar}
          eras={eras}
          projectSlug={projectSlug}
          onClose={onClose}
          editing={editing}
          details={details}
        />
      ) : (
        details()
      )}
      <footer className="mt-auto flex gap-2 border-t px-4 py-3">
        <Button
          variant="outline"
          size="sm"
          className="min-w-0 flex-1 justify-start"
          disabled={!previous}
          onClick={() => previous && onSelect(previous.id)}
          aria-label={
            previous ? `Previous event: ${previous.name}` : "No earlier event"
          }
        >
          <ChevronLeft />
          <span className="truncate">{previous?.name ?? "Start"}</span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="min-w-0 flex-1 justify-end"
          disabled={!next}
          onClick={() => next && onSelect(next.id)}
          aria-label={next ? `Next event: ${next.name}` : "No later event"}
        >
          <span className="truncate">{next?.name ?? "End"}</span>
          <ChevronRight />
        </Button>
      </footer>
    </aside>
  );
}

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Close details"
      onClick={onClose}
      className="shrink-0"
    >
      <X />
    </Button>
  );
}

function EntityChips({ event }: { event: TimelineEvent }) {
  if (event.entities.length === 0) return null;
  return (
    <div>
      <p className="eyebrow mb-1.5 text-muted-foreground">Involved</p>
      <div className="flex flex-wrap gap-1.5">
        {event.entities.map(({ entity }) => (
          <span
            key={entity.id}
            className="rounded-full bg-muted px-2.5 py-0.5 text-xs"
          >
            {entity.displayName ? (
              <>
                {entity.displayName}
                <span className="text-muted-foreground"> ({entity.name})</span>
              </>
            ) : (
              entity.name
            )}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * The statuses entities take on at this event, such as "Anakin Skywalker:
 * Deceased". Secret ones are marked; the public wiki never shows them.
 */
function StatusChanges({ event }: { event: TimelineEvent }) {
  const changes = event.statusChanges ?? [];
  if (changes.length === 0) return null;
  return (
    <div>
      <p className="eyebrow mb-1.5 text-muted-foreground">Status changes</p>
      <ul className="space-y-1 text-sm">
        {changes.map((change) => (
          <li key={change.id}>
            {change.entity.name}: {change.status}
            {change.secret && (
              <span className="ml-1.5 inline-flex items-center gap-1 rounded-full border px-1.5 py-px align-[0.1em] text-[0.7rem] text-muted-foreground">
                <Lock aria-hidden className="size-2.5" />
                Secret
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The event as text, with any actions (Edit, Delete) beside its name. */
function EventDetails({
  event,
  placement,
  calendar,
  eras,
  projectSlug,
  actions,
  onClose,
}: {
  event: TimelineEvent;
  placement: Placement | null;
  calendar: ChartCalendar;
  eras: Era[];
  projectSlug: string;
  actions?: React.ReactNode;
  onClose: () => void;
}) {
  const era = eras.find((e) => e.id === (event.eraId ?? event.era?.id));
  const duration = placement && durationLabel(placement, calendar);
  return (
    <>
      <header className="flex items-start gap-1 px-4 pt-4 pb-2">
        <h2 className="flex-1 text-lg leading-snug text-balance">
          {event.name}
        </h2>
        {actions}
        <CloseButton onClose={onClose} />
      </header>
      <div className="flex flex-col gap-3.5 overflow-y-auto px-4 pb-4">
        <p className="font-mono text-sm">
          {placement ? formatPlacement(placement, calendar) : event.date}
          {duration && (
            <span className="ml-2 text-muted-foreground">{duration}</span>
          )}
        </p>
        <div className="flex flex-wrap gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs">
            <span
              className="size-2 rounded-sm"
              style={{ backgroundColor: era?.color || DEFAULT_ERA_COLOR }}
            />
            {era?.name ?? "No era"}
          </span>
          <span className="rounded-full bg-muted px-2.5 py-0.5 font-mono text-[11px] tracking-wide uppercase">
            {SIGNIFICANCE_LABELS[event.significance]}
          </span>
        </div>
        {event.description && (
          <p className="text-sm leading-relaxed">
            <InlineReferences
              projectSlug={projectSlug}
              text={event.description}
            />
          </p>
        )}
        <EntityChips event={event} />
        <StatusChanges event={event} />
      </div>
    </>
  );
}

// ── The form's values ──

/**
 * One date as the form shows it: an ISO date in a standard calendar, or the
 * typed number in a custom one. With before-zero labels the number is a
 * distance from zero and `side` says which side; otherwise `side` is unused.
 */
interface DateDraft {
  text: string;
  side: ZeroSide;
}

interface EventFormValues {
  name: string;
  description: string;
  eraSlug: string | null;
  significance: Significance;
  /** Null when the event's date has no place on this calendar. */
  dates: { start: DateDraft; end: DateDraft | null } | null;
}

function toDateDraft(value: number, calendar: ChartCalendar): DateDraft {
  if (calendar.mode === "standard") {
    return { text: formatIsoDate(value), side: "after" };
  }
  if (hasBeforeZeroLabels(calendar)) {
    const { magnitude, side } = toSidedValue(value);
    return { text: String(magnitude), side };
  }
  return { text: String(value), side: "after" };
}

/** The chart value a date draft stands for, or null when it is not a date. */
function draftValue(draft: DateDraft, calendar: ChartCalendar): number | null {
  if (calendar.mode === "standard") return parseIsoDate(draft.text);
  const parsed = Number(draft.text);
  if (draft.text.trim() === "" || !Number.isFinite(parsed)) return null;
  if (!hasBeforeZeroLabels(calendar)) return parsed;
  return parsed < 0
    ? null
    : fromSidedValue({ magnitude: parsed, side: draft.side });
}

function formValues(
  event: TimelineEvent,
  placement: Placement | null,
  calendar: ChartCalendar,
  eras: Era[],
): EventFormValues {
  return {
    name: event.name,
    description: event.description ?? "",
    eraSlug:
      eras.find((e) => e.id === (event.eraId ?? event.era?.id))?.slug ?? null,
    significance: event.significance,
    dates: placement && {
      start: toDateDraft(placement.start, calendar),
      end: placement.end === null ? null : toDateDraft(placement.end, calendar),
    },
  };
}

/** The placement the form's dates describe, or null when one is not a date. */
function formPlacement(
  dates: EventFormValues["dates"],
  calendar: ChartCalendar,
): Placement | null {
  if (!dates) return null;
  const start = draftValue(dates.start, calendar);
  const end = dates.end ? draftValue(dates.end, calendar) : null;
  if (start === null || (dates.end && end === null)) return null;
  return { start, end };
}

/** The problem to fix before the form can be saved, or null. */
function formProblem(
  values: EventFormValues,
  calendar: ChartCalendar,
): string | null {
  if (!values.name.trim()) return "Enter a name.";
  const { dates } = values;
  if (!dates) return null;
  const start = draftValue(dates.start, calendar);
  if (start === null) {
    return dates.end ? "Enter a start date." : "Enter a date.";
  }
  if (!dates.end) return null;
  const end = draftValue(dates.end, calendar);
  if (end === null) return "Enter an end date.";
  if (end <= start) return "The end must come after the start.";
  return null;
}

/** The fields that differ from the values the form opened with, as one update. */
function changedFields(
  before: EventFormValues,
  after: EventFormValues,
  calendar: ChartCalendar,
): EventUpdate {
  const update: EventUpdate = {};
  const name = after.name.trim();
  if (name !== before.name.trim()) update.name = name;
  const description = after.description.trim() || null;
  if (description !== (before.description.trim() || null)) {
    update.description = description;
  }
  if (after.significance !== before.significance) {
    update.significance = after.significance;
  }
  // An empty slug clears the era.
  if (after.eraSlug !== before.eraSlug) update.eraSlug = after.eraSlug ?? "";
  const placement = formPlacement(after.dates, calendar);
  const opened = formPlacement(before.dates, calendar);
  if (placement && !(opened && samePlacement(placement, opened))) {
    Object.assign(update, placementPatch(placement, calendar));
  }
  return update;
}

// ── Editing ──

/**
 * The card with an Edit button, and the form while editing. Saving sends
 * the changed fields as one update, so a save is one history entry and one
 * undo step. It follows the record pages' sections (useSectionEdit): the
 * form keeps a draft of unsaved changes, leaving the page asks first, and
 * Ctrl+S saves. Escape cancels a form without changes and asks before
 * discarding one with changes.
 */
function EditableEvent({
  event,
  placement,
  calendar,
  eras,
  projectSlug,
  onClose,
  editing,
  details,
}: {
  event: TimelineEvent;
  placement: Placement | null;
  calendar: ChartCalendar;
  eras: Era[];
  projectSlug: string;
  onClose: () => void;
  editing: NonNullable<EventCardProps["editing"]>;
  details: (actions: React.ReactNode) => React.ReactNode;
}) {
  const { draftKey, save, remove, startInEditMode, onEditStateChange } =
    editing;
  const initial = useMemo(
    () => formValues(event, placement, calendar, eras),
    [event, placement, calendar, eras],
  );
  // The values the form opened with. Save sends only what differs from them,
  // so a change made elsewhere meanwhile (an undo) is not written back.
  const [baseline, setBaseline] = useState(initial);
  const section = useSectionEdit<EventFormValues>({
    draftKey,
    initial,
    onSave: (values) => save(changedFields(baseline, values, calendar)),
    validate: (values) => formProblem(values, calendar),
  });
  const { open: openSection } = section;
  const openEditor = useCallback(() => {
    setBaseline(initial);
    openSection();
  }, [initial, openSection]);

  // A new event opens in edit mode with its placeholder name selected. The
  // baseline is already the new event's values, so opening needs no reset.
  const nameRef = useRef<HTMLInputElement>(null);
  const newEvent = useRef<"waiting" | "opened" | "done">(
    startInEditMode ? "waiting" : "done",
  );
  useEffect(() => {
    if (newEvent.current !== "waiting") return;
    newEvent.current = "opened";
    if (!section.editing) openSection();
  }, [section.editing, openSection]);
  useEffect(() => {
    if (newEvent.current !== "opened" || !section.editing) return;
    newEvent.current = "done";
    nameRef.current?.select();
  }, [section.editing]);

  useEffect(() => {
    if (!section.editing) return;
    onEditStateChange({ dirty: section.dirty, discard: section.cancel });
    return () => onEditStateChange(null);
  }, [section.editing, section.dirty, section.cancel, onEditStateChange]);

  const deleteEvent = () => {
    section.cancel();
    remove();
  };
  const deleteButton = (
    <Button
      variant="outline"
      size="sm"
      className="self-start text-destructive"
      onClick={deleteEvent}
    >
      <Trash2 />
      Delete
    </Button>
  );

  if (!section.editing) {
    return (
      <>
        {details(
          <SectionEditButton
            section={{ ...section, open: openEditor }}
            label="event"
          />,
        )}
        <div className="px-4 pb-4">{deleteButton}</div>
      </>
    );
  }

  return (
    <EventForm
      section={section}
      calendar={calendar}
      eras={eras}
      projectSlug={projectSlug}
      nameRef={nameRef}
      onClose={onClose}
      deleteButton={deleteButton}
    />
  );
}

function EventForm({
  section,
  calendar,
  eras,
  projectSlug,
  nameRef,
  onClose,
  deleteButton,
}: {
  section: SectionEdit<EventFormValues>;
  calendar: ChartCalendar;
  eras: Era[];
  projectSlug: string;
  nameRef: React.RefObject<HTMLInputElement | null>;
  onClose: () => void;
  deleteButton: React.ReactNode;
}) {
  const { values, setValues, formProps } = section;
  const set = (patch: Partial<EventFormValues>) =>
    setValues((current) => ({ ...current, ...patch }));
  const problem = formProblem(values, calendar);
  const message = section.error ?? problem;
  const canSave = section.dirty && problem === null && !section.saving;

  const onKeyDown = (event: React.KeyboardEvent) => {
    formProps.onKeyDown(event);
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      !section.dirty ||
      section.saving
    ) {
      return;
    }
    // Menus render in portals outside the form; their Escape closes the menu.
    if (!(event.target instanceof Node)) return;
    if (!formProps.ref.current?.contains(event.target)) return;
    event.preventDefault();
    void confirmDiscard().then((discard) => {
      if (discard) section.cancel();
    });
  };

  return (
    <div
      {...formProps}
      onKeyDown={onKeyDown}
      className="flex min-h-0 flex-1 flex-col"
    >
      <header className="flex items-start gap-2 px-4 pt-4 pb-2">
        <Label htmlFor="event-card-name" className="sr-only">
          Name
        </Label>
        <Input
          id="event-card-name"
          ref={nameRef}
          value={values.name}
          onChange={(e) => set({ name: e.target.value })}
          aria-invalid={values.name.trim() === ""}
          className="h-9 flex-1 font-display text-base"
        />
        <CloseButton onClose={onClose} />
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 pb-4">
        {values.dates ? (
          <DateFields
            dates={values.dates}
            calendar={calendar}
            onChange={(dates) => set({ dates })}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            This event&apos;s date has no place on this calendar. Edit it in the
            list view.
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label className="text-xs">Era</Label>
            <Select
              items={Object.fromEntries(eras.map((e) => [e.slug, e.name]))}
              value={values.eraSlug}
              onValueChange={(value) => set({ eraSlug: value ?? null })}
            >
              <SelectTrigger size="sm" className="w-full" aria-label="Era">
                <SelectValue placeholder="No era" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={null}>No era</SelectItem>
                {eras.map((e) => (
                  <SelectItem key={e.slug} value={e.slug}>
                    <span
                      className="size-2 rounded-sm"
                      style={{ backgroundColor: e.color || DEFAULT_ERA_COLOR }}
                    />
                    {e.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Significance</Label>
            <Select
              items={SIGNIFICANCE_LABELS}
              value={values.significance}
              onValueChange={(value) =>
                value && set({ significance: value as Significance })
              }
            >
              <SelectTrigger
                size="sm"
                className="w-full"
                aria-label="Significance"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(SIGNIFICANCE_LABELS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="event-card-description" className="text-xs">
            Description
          </Label>
          <ReferenceTextarea
            id="event-card-description"
            projectSlug={projectSlug}
            value={values.description}
            onValueChange={(description) => set({ description })}
            rows={4}
          />
        </div>
        {deleteButton}
      </div>
      <div className="border-t px-4 pb-3">
        {section.restoredDraft && (
          <p className="mt-3 text-xs text-muted-foreground">
            Restored unsaved changes from your last visit.
          </p>
        )}
        {message && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {message}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="ghost"
            onClick={section.cancel}
            disabled={section.saving}
          >
            Cancel
          </Button>
          <Button onClick={() => void section.save()} disabled={!canSave}>
            {section.saving ? "Saving..." : "Save"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** The "Point in time / Span" switch and the date fields. */
function DateFields({
  dates,
  calendar,
  onChange,
}: {
  dates: NonNullable<EventFormValues["dates"]>;
  calendar: ChartCalendar;
  onChange: (dates: NonNullable<EventFormValues["dates"]>) => void;
}) {
  const isSpan = dates.end !== null;
  const placement = formPlacement(dates, calendar);
  const duration =
    placement && placement.end !== null && placement.end > placement.start
      ? durationLabel(placement, calendar)
      : null;

  const setKind = (kind: "point" | "span") => {
    if (kind === "point") {
      onChange({ start: dates.start, end: null });
      return;
    }
    if (dates.end) return;
    const start = draftValue(dates.start, calendar);
    const end =
      start === null
        ? dates.start
        : toDateDraft(
            withKind({ start, end: null }, "span", calendar).end ?? start,
            calendar,
          );
    onChange({ start: dates.start, end });
  };

  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label="Kind of event"
        className="flex rounded-lg border p-0.5"
      >
        {(["point", "span"] as const).map((kind) => (
          <Button
            key={kind}
            size="xs"
            variant={(kind === "span") === isSpan ? "secondary" : "ghost"}
            aria-pressed={(kind === "span") === isSpan}
            className="flex-1"
            onClick={() => setKind(kind)}
          >
            {kind === "point" ? "Point in time" : "Span"}
          </Button>
        ))}
      </div>
      <div className={cn("grid gap-2", isSpan && "sm:grid-cols-2")}>
        <DateField
          label={isSpan ? "Start" : "Date"}
          draft={dates.start}
          calendar={calendar}
          onChange={(start) => onChange({ ...dates, start })}
        />
        {dates.end && (
          <DateField
            label="End"
            draft={dates.end}
            calendar={calendar}
            onChange={(end) => onChange({ ...dates, end })}
          />
        )}
      </div>
      {duration && <p className="text-xs text-muted-foreground">{duration}</p>}
    </div>
  );
}

/**
 * One date. A custom calendar with before-zero labels takes a distance from
 * zero and a side ("22" and "BBY"); other custom calendars take the signed
 * number, shown with its label. A standard calendar uses a date picker.
 */
function DateField({
  label,
  draft,
  calendar,
  onChange,
}: {
  label: string;
  draft: DateDraft;
  calendar: ChartCalendar;
  onChange: (draft: DateDraft) => void;
}) {
  const id = `event-card-${label.toLowerCase()}`;
  const value = draftValue(draft, calendar);

  if (calendar.mode === "standard") {
    const year =
      value === null ? new Date().getFullYear() : new Date(value).getFullYear();
    return (
      <div className="min-w-0 space-y-1">
        <Label className="text-xs">{label}</Label>
        <DatePicker
          value={value === null ? undefined : new Date(value)}
          onChange={(date) =>
            onChange({
              text: date ? formatIsoDate(date.getTime()) : "",
              side: draft.side,
            })
          }
          className="h-8 w-full text-xs"
          minYear={Math.min(year - 200, 1900)}
          maxYear={Math.max(year + 200, 3000)}
        />
      </div>
    );
  }

  const sided = hasBeforeZeroLabels(calendar);
  const input = (
    <Input
      id={id}
      type="number"
      step="any"
      min={sided ? 0 : undefined}
      value={draft.text}
      onChange={(e) => onChange({ text: e.target.value, side: draft.side })}
      aria-invalid={value === null}
      className="h-8 min-w-0 font-mono text-sm"
    />
  );

  if (sided) {
    const sides = {
      before: zeroSideLabel("before", calendar),
      after: zeroSideLabel("after", calendar),
    };
    return (
      <div className="min-w-0 space-y-1">
        <Label htmlFor={id} className="text-xs">
          {label}
        </Label>
        <div className="flex gap-1.5">
          {input}
          <Select
            items={sides}
            value={draft.side}
            onValueChange={(side) => {
              if (side === "before" || side === "after") {
                onChange({ text: draft.text, side });
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="h-8 shrink-0"
              aria-label={`${label} side of zero`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="before">{sides.before}</SelectItem>
              <SelectItem value="after">{sides.after}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id} className="text-xs">
        {label}
        {value !== null && (
          <span className="ml-1.5 font-mono font-normal text-muted-foreground">
            {formatPosition(value, calendar)}
          </span>
        )}
      </Label>
      {input}
    </div>
  );
}
