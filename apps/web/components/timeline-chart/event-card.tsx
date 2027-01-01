"use client";

import { ageText } from "@loreum/references";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Trash2, X } from "lucide-react";
import type { Era, Significance, TimelineEvent } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { cn } from "@/lib/utils";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { EventParticipantsField } from "@/components/event-participants-field";
import { SectionedReferences } from "@/components/references/sectioned-references";
import {
  sectionedText,
  sectionsOf,
  sectionsToSave,
  upgradeTextDraft,
  type SectionedText,
} from "@/lib/text-sections";
import {
  SectionEditButton,
  useSectionEdit,
  type SectionEdit,
} from "@/components/workspace/section-edit";
import { sameValues } from "@/lib/drafts";
import { LiveRecordForm } from "@/components/live/live-record";
import { EditConflicts } from "@/components/workspace/edit-conflicts";
import { useIsLive } from "@/lib/live/live-page";
import { wordsOf } from "@/lib/live/use-meanwhile";
import { confirmDiscard } from "@/lib/unsaved-changes";
import { DEFAULT_ERA_COLOR, SIGNIFICANCE_LABELS } from "@/lib/timeline-style";
import {
  durationLabel,
  formatPlacement,
  endDateOf,
  placementOf,
  placementPatch,
  startDateOf,
  withKind,
  type ChartCalendar,
  type Placement,
} from "@/lib/timeline-chart/calendar";
import { samePlacement } from "@/lib/timeline-chart/drag";
import type { EventUpdate } from "./use-timeline-editor";
import { StatusChangeList } from "./status-changes";
import { lastPosition } from "@/lib/world-dates";
import {
  CalendarDateField,
  dateDraftOf,
  draftDate,
  unreadableDateMessage,
  type DateDraft,
} from "@/components/calendar-date-field";
import { SecretBadge } from "@/components/secret-controls";
import { DeleteEventDialog } from "@/components/delete-event-dialog";
import {
  checkEventDeletion,
  revealedByDeletion,
  type EventDeletionCheck,
} from "@/lib/event-deletion";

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
      className="absolute inset-x-4 bottom-3 z-20 flex h-[62%] flex-col overflow-hidden rounded-xl border bg-card shadow-xl sm:inset-x-auto sm:inset-y-3 sm:right-4 sm:h-auto sm:w-[min(560px,60%)] sm:min-w-[360px]"
    >
      {editing ? (
        <LiveRecordForm model="TimelineEvent" id={event.id} opensToRead>
          {(others) => (
            <EditableEvent
              event={event}
              placement={placement}
              calendar={calendar}
              eras={eras}
              projectSlug={projectSlug}
              onClose={onClose}
              editing={editing}
              others={others}
              details={details}
            />
          )}
        </LiveRecordForm>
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
            {entity.age && (
              <span className="text-muted-foreground">
                {" · "}
                {ageText(entity.age)}
              </span>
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
  if (!event.statusChanges?.length) return null;
  return (
    <div>
      <p className="eyebrow mb-1.5 text-muted-foreground">Status changes</p>
      <StatusChangeList changes={event.statusChanges} />
    </div>
  );
}

/** Lore articles about the event, each linking to its article. */
function LoreArticles({
  event,
  projectSlug,
}: {
  event: TimelineEvent;
  projectSlug: string;
}) {
  if (!event.loreArticles?.length) return null;
  return (
    <div>
      <p className="eyebrow mb-1.5 text-muted-foreground">Lore</p>
      <ul className="space-y-0.5 text-sm">
        {event.loreArticles.map((article) => (
          <li key={article.id}>
            <Link
              href={`/projects/${projectSlug}/lore/${article.slug}`}
              className="hover:underline"
            >
              {article.title}
            </Link>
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
          {event.secret && <SecretBadge />}
        </div>
        {event.description && (
          <SectionedReferences
            projectSlug={projectSlug}
            text={event.description}
            sections={sectionsOf(event)}
            className="text-sm leading-relaxed"
          />
        )}
        <EntityChips event={event} />
        <StatusChanges event={event} />
        <LoreArticles event={event} projectSlug={projectSlug} />
      </div>
    </>
  );
}

// ── The form's values ──

interface EventFormValues {
  name: string;
  description: SectionedText;
  eraSlug: string | null;
  significance: Significance;
  /** The slugs of the entities that take part, in order. */
  entitySlugs: string[];
  /** Null when the event's date has no place on this calendar. */
  dates: { start: DateDraft; end: DateDraft | null } | null;
}

function formValues(
  event: TimelineEvent,
  placement: Placement | null,
  calendar: ChartCalendar,
  eras: Era[],
): EventFormValues {
  const end = placement && endDateOf(placement);
  return {
    name: event.name,
    description: sectionedText(event.description, sectionsOf(event)),
    eraSlug:
      eras.find((e) => e.id === (event.eraId ?? event.era?.id))?.slug ?? null,
    significance: event.significance,
    entitySlugs: event.entities.map((link) => link.entity.slug),
    dates: placement && {
      start: dateDraftOf(startDateOf(placement), calendar),
      end: end && dateDraftOf(end, calendar),
    },
  };
}

/** A draft kept before descriptions had sections. */
function upgradeEventDraft(draft: unknown, initial: EventFormValues): unknown {
  if (!draft || typeof draft !== "object" || !("description" in draft)) {
    return draft;
  }
  return {
    ...draft,
    description: upgradeTextDraft(draft.description, initial.description),
  };
}

/** The placement the form's dates describe, or null when one is not a date. */
function formPlacement(
  dates: EventFormValues["dates"],
  calendar: ChartCalendar,
): Placement | null {
  if (!dates) return null;
  const start = draftDate(dates.start, calendar);
  const end = dates.end ? draftDate(dates.end, calendar) : null;
  if (start === null || (dates.end && end === null)) return null;
  return placementOf(start, end);
}

/** The problem to fix before the form can be saved, or null. */
function formProblem(
  values: EventFormValues,
  calendar: ChartCalendar,
): string | null {
  if (!values.name.trim()) return "Enter a name.";
  const { dates } = values;
  if (!dates) return null;
  const start = draftDate(dates.start, calendar);
  if (start === null) {
    const field = dates.end ? "start date" : "date";
    return dates.start.unreadable
      ? unreadableDateMessage(field, calendar)
      : `Enter a ${field}.`;
  }
  if (!dates.end) return null;
  const end = draftDate(dates.end, calendar);
  if (end === null) {
    return dates.end.unreadable
      ? unreadableDateMessage("end date", calendar)
      : "Enter an end date.";
  }
  // "1182 to Harvest 1182" is a span too: only its last day has to be later.
  if (
    end.value < start.value ||
    lastPosition(end, calendar) <= start.value ||
    (end.value === start.value && end.written === start.written)
  ) {
    return "The end must come after the start.";
  }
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
  const description = after.description.text.trim() || null;
  const { sections } = sectionsToSave("description", after.description);
  if (
    description !== (before.description.text.trim() || null) ||
    !sameValues(
      sections,
      sectionsToSave("description", before.description).sections,
    )
  ) {
    update.description = description;
    if (sections) update.sections = sections;
  }
  if (after.significance !== before.significance) {
    update.significance = after.significance;
  }
  // An empty slug clears the era.
  if (after.eraSlug !== before.eraSlug) update.eraSlug = after.eraSlug ?? "";
  // The list replaces the event's links, so it is sent only when changed.
  if (after.entitySlugs.join() !== before.entitySlugs.join()) {
    update.entitySlugs = after.entitySlugs;
  }
  const placement = formPlacement(after.dates, calendar);
  const opened = formPlacement(before.dates, calendar);
  if (placement && !(opened && samePlacement(placement, opened))) {
    Object.assign(update, placementPatch(placement, calendar, opened));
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
  others,
  details,
}: {
  event: TimelineEvent;
  placement: Placement | null;
  calendar: ChartCalendar;
  eras: Era[];
  projectSlug: string;
  onClose: () => void;
  editing: NonNullable<EventCardProps["editing"]>;
  /** Who else has the event open. */
  others: React.ReactNode;
  details: (actions: React.ReactNode) => React.ReactNode;
}) {
  const { draftKey, save, remove, startInEditMode, onEditStateChange } =
    editing;
  const initial = useMemo(
    () => formValues(event, placement, calendar, eras),
    [event, placement, calendar, eras],
  );
  // The values the form opened with. Save sends only what differs from them,
  // so a change made elsewhere meanwhile (an undo) is not written back. On a
  // live page the form has merged with what is stored, so it sends what
  // differs from that.
  const [baseline, setBaseline] = useState(initial);
  const live = useIsLive();
  const section = useSectionEdit<EventFormValues>({
    draftKey,
    initial,
    onSave: (values) =>
      save(changedFields(live ? initial : baseline, values, calendar)),
    meanwhile: wordsOf(
      {
        name: "Name",
        description: "Description",
        eraSlug: "Era",
        significance: "Significance",
        entitySlugs: "Taking part",
        dates: "Date",
      },
      {
        eraSlug: (slug) =>
          eras.find((era) => era.slug === slug)?.name ?? "No era",
        significance: (value) => SIGNIFICANCE_LABELS[value as Significance],
        dates: (value) => {
          const shown = formPlacement(
            value as EventFormValues["dates"],
            calendar,
          );
          return shown ? formatPlacement(shown, calendar) : undefined;
        },
      },
    ),
    validate: (values) => formProblem(values, calendar),
    upgradeDraft: upgradeEventDraft,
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

  // The chart deletes at once and offers undo, and asks first only when
  // players or the public would start to see something, or might.
  const [checkingDelete, setCheckingDelete] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deletionCheck, setDeletionCheck] =
    useState<EventDeletionCheck>("loading");
  // A card closed while the check runs must not delete or ask any more.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const deleteEvent = () => {
    section.cancel();
    remove();
  };
  const requestDelete = async () => {
    setCheckingDelete(true);
    const check = await checkEventDeletion(projectSlug, event.id);
    if (!mounted.current) return;
    setCheckingDelete(false);
    if (check !== "failed" && !revealedByDeletion(check).length) {
      deleteEvent();
      return;
    }
    setDeletionCheck(check);
    setConfirming(true);
  };
  const deleteButton = (
    <>
      <Button
        variant="outline"
        size="sm"
        className="self-start text-destructive"
        onClick={() => void requestDelete()}
        disabled={checkingDelete}
      >
        <Trash2 />
        Delete
      </Button>
      <DeleteEventDialog
        open={confirming}
        onOpenChange={setConfirming}
        event={event}
        check={deletionCheck}
        onConfirm={async () => deleteEvent()}
      />
    </>
  );

  if (!section.editing) {
    return (
      <>
        {details(
          <>
            {others}
            <SectionEditButton
              section={{ ...section, open: openEditor }}
              label="event"
            />
          </>,
        )}
        <div className="px-4 pb-4">{deleteButton}</div>
      </>
    );
  }

  return (
    <EventForm
      event={event}
      section={section}
      calendar={calendar}
      eras={eras}
      projectSlug={projectSlug}
      nameRef={nameRef}
      others={others}
      onClose={onClose}
      deleteButton={deleteButton}
    />
  );
}

function EventForm({
  event,
  section,
  calendar,
  eras,
  projectSlug,
  nameRef,
  others,
  onClose,
  deleteButton,
}: {
  event: TimelineEvent;
  section: SectionEdit<EventFormValues>;
  calendar: ChartCalendar;
  eras: Era[];
  projectSlug: string;
  nameRef: React.RefObject<HTMLInputElement | null>;
  others: React.ReactNode;
  onClose: () => void;
  deleteButton: React.ReactNode;
}) {
  const { values, setValues, formProps } = section;
  const set = (patch: Partial<EventFormValues>) =>
    setValues((current) => ({ ...current, ...patch }));
  const problem = formProblem(values, calendar);
  const message = section.error ?? problem;
  const canSave =
    section.dirty &&
    problem === null &&
    !section.saving &&
    section.conflicts.length === 0;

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
        {others}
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
        <EventParticipantsField
          id="event-card-entities"
          projectSlug={projectSlug}
          value={values.entitySlugs}
          onChange={(entitySlugs) => set({ entitySlugs })}
          linked={event.entities.map((link) => link.entity)}
          journey={Boolean(event.travelledFromId ?? event.travelledFrom)}
        />
        <div className="space-y-1">
          <Label htmlFor="event-card-description" className="text-xs">
            Description
          </Label>
          <ReferenceTextarea
            id="event-card-description"
            projectSlug={projectSlug}
            value={values.description.text}
            sections={values.description.sections}
            onValueChange={(text, sections) =>
              setValues((current) => ({
                ...current,
                description: {
                  ...current.description,
                  text,
                  sections: current.description.sections && sections,
                },
              }))
            }
            rows={4}
          />
        </div>
        {deleteButton}
      </div>
      <div className="border-t px-4 pb-3">
        <EditConflicts
          conflicts={section.conflicts}
          className="mt-3 max-h-60 overflow-y-auto"
        />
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
    const start = draftDate(dates.start, calendar);
    const span = start && withKind(placementOf(start, null), "span", calendar);
    const end = span
      ? dateDraftOf(endDateOf(span) ?? start, calendar)
      : { text: dates.start.text, side: dates.start.side };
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
        <CalendarDateField
          id={`event-card-${isSpan ? "start" : "date"}`}
          label={isSpan ? "Start" : "Date"}
          draft={dates.start}
          calendar={calendar}
          onChange={(start) => onChange({ ...dates, start })}
        />
        {dates.end && (
          <CalendarDateField
            id="event-card-end"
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
