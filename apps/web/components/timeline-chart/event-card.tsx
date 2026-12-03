"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Trash2, X } from "lucide-react";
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
} from "@/lib/timeline-chart/calendar";
import { formatIsoDate, parseIsoDate } from "@/lib/timeline-dates";
import type { EventUpdate } from "./use-timeline-editor";

/** Text fields save this long after the last keystroke. */
const SAVE_DELAY_MS = 600;

interface Neighbor {
  id: string;
  name: string;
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
  /** Present when the user can edit the world; the card is then the editor. */
  editing?: {
    update: (update: EventUpdate) => void;
    remove: () => void;
    /** Focuses the name with its text selected, for an event just added. */
    focusName: boolean;
  };
}

/**
 * Text that saves itself: `saved` is the stored value, edits are shown at
 * once and saved after a pause, on blur, or when the card closes. While no
 * edit is waiting the field follows `saved`, so an undo shows up in it.
 */
function useAutosavedText(
  saved: string,
  save: (value: string) => void,
  isValid: (value: string) => boolean = () => true,
) {
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ draft, saved, save, isValid });
  useEffect(() => {
    latest.current = { draft, saved, save, isValid };
  });

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const {
      draft: value,
      saved: stored,
      save: commit,
      isValid: valid,
    } = latest.current;
    if (value === null) return;
    if (value !== stored && valid(value)) commit(value);
    setDraft(null);
  };

  // Saves what is waiting when the card closes or shows another event.
  useEffect(() => () => flush(), []);

  const change = (value: string) => {
    setDraft(value);
    latest.current.draft = value;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const {
        draft: waiting,
        saved: stored,
        save: commit,
        isValid: valid,
      } = latest.current;
      if (waiting !== null && waiting !== stored && valid(waiting)) {
        commit(waiting);
      }
    }, SAVE_DELAY_MS);
  };

  return { value: draft ?? saved, change, flush };
}

/** The event's details, and its editor when the world can be edited. */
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
  const era = eras.find((e) => e.id === (event.eraId ?? event.era?.id));

  return (
    <aside
      aria-label="Event details"
      className="absolute inset-x-4 bottom-3 z-20 flex h-[62%] flex-col overflow-hidden rounded-xl border bg-card shadow-xl sm:inset-x-auto sm:inset-y-3 sm:right-4 sm:h-auto sm:w-[360px]"
    >
      {editing ? (
        <EditableBody
          key={event.id}
          event={event}
          placement={placement}
          calendar={calendar}
          eras={eras}
          projectSlug={projectSlug}
          onClose={onClose}
          editing={editing}
        />
      ) : (
        <ReadOnlyBody
          event={event}
          placement={placement}
          calendar={calendar}
          eraName={era?.name ?? null}
          eraColor={era?.color || DEFAULT_ERA_COLOR}
          projectSlug={projectSlug}
          onClose={onClose}
        />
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

function ReadOnlyBody({
  event,
  placement,
  calendar,
  eraName,
  eraColor,
  projectSlug,
  onClose,
}: {
  event: TimelineEvent;
  placement: Placement | null;
  calendar: ChartCalendar;
  eraName: string | null;
  eraColor: string;
  projectSlug: string;
  onClose: () => void;
}) {
  const duration = placement && durationLabel(placement, calendar);
  return (
    <>
      <header className="flex items-start gap-2 px-4 pt-4 pb-2">
        <h2 className="flex-1 text-lg leading-snug text-balance">
          {event.name}
        </h2>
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
              style={{ backgroundColor: eraColor }}
            />
            {eraName ?? "No era"}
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
      </div>
    </>
  );
}

function EditableBody({
  event,
  placement,
  calendar,
  eras,
  projectSlug,
  onClose,
  editing,
}: {
  event: TimelineEvent;
  placement: Placement | null;
  calendar: ChartCalendar;
  eras: Era[];
  projectSlug: string;
  onClose: () => void;
  editing: NonNullable<EventCardProps["editing"]>;
}) {
  const { update, remove, focusName } = editing;
  const name = useAutosavedText(
    event.name,
    (value) => update({ name: value.trim() }),
    (value) => value.trim().length > 0,
  );
  const description = useAutosavedText(event.description ?? "", (value) =>
    update({ description: value.trim() || null }),
  );

  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focusName) return;
    nameRef.current?.focus();
    nameRef.current?.select();
  }, [focusName]);

  const eraSlug =
    eras.find((e) => e.id === (event.eraId ?? event.era?.id))?.slug ?? null;
  const savePlacement = (next: Placement) =>
    update(placementPatch(next, calendar));
  const duration = placement && durationLabel(placement, calendar);

  return (
    <>
      <header className="flex items-start gap-2 px-4 pt-4 pb-2">
        <Label htmlFor="event-card-name" className="sr-only">
          Name
        </Label>
        <Input
          id="event-card-name"
          ref={nameRef}
          value={name.value}
          onChange={(e) => name.change(e.target.value)}
          onBlur={name.flush}
          onKeyDown={(e) => {
            if (e.key === "Enter") name.flush();
          }}
          aria-invalid={name.value.trim() === ""}
          className="h-9 flex-1 font-display text-base"
        />
        <CloseButton onClose={onClose} />
      </header>
      <div className="flex flex-col gap-3.5 overflow-y-auto px-4 pb-4">
        {placement ? (
          <PlacementFields
            placement={placement}
            calendar={calendar}
            duration={duration}
            onChange={savePlacement}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            This event&apos;s date ({event.date}) has no place on this calendar.
            Edit it in the list view.
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label className="text-xs">Era</Label>
            <Select
              items={Object.fromEntries(eras.map((e) => [e.slug, e.name]))}
              value={eraSlug}
              onValueChange={(value) => update({ eraSlug: value ?? "" })}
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
              value={event.significance}
              onValueChange={(value) =>
                value && update({ significance: value as Significance })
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
          <div onBlur={description.flush}>
            <ReferenceTextarea
              id="event-card-description"
              projectSlug={projectSlug}
              value={description.value}
              onValueChange={description.change}
              rows={4}
            />
          </div>
        </div>
        <EntityChips event={event} />
        <Button
          variant="outline"
          size="sm"
          className="self-start text-destructive"
          onClick={remove}
        >
          <Trash2 />
          Delete
        </Button>
      </div>
    </>
  );
}

/** The "Point in time / Span" switch and the date fields. */
function PlacementFields({
  placement,
  calendar,
  duration,
  onChange,
}: {
  placement: Placement;
  calendar: ChartCalendar;
  duration: string | null;
  onChange: (placement: Placement) => void;
}) {
  const isSpan = placement.end !== null;
  const setStart = (start: number) => {
    if (placement.end !== null && start >= placement.end) return;
    onChange({ start, end: placement.end });
  };
  const setEnd = (end: number) => {
    if (end <= placement.start) return;
    onChange({ start: placement.start, end });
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
            onClick={() => onChange(withKind(placement, kind, calendar))}
          >
            {kind === "point" ? "Point in time" : "Span"}
          </Button>
        ))}
      </div>
      <div className={cn("grid gap-2", isSpan && "sm:grid-cols-2")}>
        <PositionField
          label={isSpan ? "Start" : "Date"}
          value={placement.start}
          calendar={calendar}
          onChange={setStart}
        />
        {placement.end !== null && (
          <PositionField
            label="End"
            value={placement.end}
            calendar={calendar}
            onChange={setEnd}
          />
        )}
      </div>
      {duration && <p className="text-xs text-muted-foreground">{duration}</p>}
    </div>
  );
}

/**
 * One date, saved on blur or Enter. A custom calendar with before-zero labels
 * takes a distance from zero and a side ("22" and "BBY") and saves the signed
 * value; other custom calendars take the signed number, shown with its label.
 * A standard calendar uses a date picker.
 */
function PositionField({
  label,
  value,
  calendar,
  onChange,
}: {
  label: string;
  value: number;
  calendar: ChartCalendar;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const id = `event-card-${label.toLowerCase()}`;

  if (calendar.mode === "standard") {
    const year = new Date(value).getFullYear();
    return (
      <div className="min-w-0 space-y-1">
        <Label className="text-xs">{label}</Label>
        <DatePicker
          value={new Date(value)}
          onChange={(date) => {
            if (!date) return;
            const local = parseIsoDate(formatIsoDate(date.getTime()));
            if (local !== null) onChange(local);
          }}
          className="h-8 w-full text-xs"
          minYear={Math.min(year - 200, 1900)}
          maxYear={Math.max(year + 200, 3000)}
        />
      </div>
    );
  }

  const sided = hasBeforeZeroLabels(calendar) ? toSidedValue(value) : null;
  /** The signed value the typed number stands for, or null when it is not one. */
  const typedValue = (text: string): number | null => {
    const parsed = Number(text);
    if (text.trim() === "" || !Number.isFinite(parsed)) return null;
    if (!sided) return parsed;
    // With sided labels the number is a distance from zero.
    return parsed < 0
      ? null
      : fromSidedValue({ magnitude: parsed, side: sided.side });
  };
  const commit = () => {
    if (draft === null) return;
    const next = typedValue(draft);
    if (next !== null && next !== value) onChange(next);
    setDraft(null);
  };
  const shown = sided ? sided.magnitude : value;
  const input = (
    <Input
      id={id}
      type="number"
      step="any"
      min={sided ? 0 : undefined}
      value={draft ?? String(shown)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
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
            value={sided.side}
            onValueChange={(side) => {
              if (side !== "before" && side !== "after") return;
              const next = fromSidedValue({ magnitude: sided.magnitude, side });
              if (next !== value) onChange(next);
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
        <span className="ml-1.5 font-mono font-normal text-muted-foreground">
          {formatPosition(value, calendar)}
        </span>
      </Label>
      {input}
    </div>
  );
}
