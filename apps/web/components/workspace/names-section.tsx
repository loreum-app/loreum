"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Lock, Plus, Trash2 } from "lucide-react";
import { formerNameIsSecret } from "@loreum/references";
import type {
  EntityName,
  EntityNameBound,
  EntityNameInput,
  EntityNameBoundInput,
  FormerSlug,
  TimelineEvent,
} from "@loreum/types";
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
import { api, ApiError } from "@/lib/api";
import { namePeriod } from "@/lib/entity-names";
import {
  timelineMode,
  type TimelineConfig,
  type TimelineMode,
} from "@/lib/timeline-dates";
import { cn } from "@/lib/utils";
import { EventPicker } from "./event-picker";
import { SectionEditButton, SectionForm, useSectionEdit } from "./section-edit";

/** One end of a period as the form holds it. */
export type BoundDraft =
  | { kind: "open" }
  | { kind: "event"; eventId: string }
  | { kind: "date"; date: string; dateValue: string };

export interface NameDraft {
  /**
   * Keys the row while it is edited: the stored name's id, sent so a renamed
   * name keeps its row, or `new-N` for a name added in this form.
   */
  rowId: string;
  name: string;
  secret: boolean;
  start: BoundDraft;
  end: BoundDraft;
}

const OPEN: BoundDraft = { kind: "open" };

const NEW_ROW_PREFIX = "new-";

const BOUND_KINDS = { open: "Open", event: "Event", date: "Date" } as const;

function boundDraft(bound: EntityNameBound | null): BoundDraft {
  if (!bound) return OPEN;
  if (bound.eventId) return { kind: "event", eventId: bound.eventId };
  return {
    kind: "date",
    date: bound.date ?? "",
    dateValue: bound.dateValue !== null ? String(bound.dateValue) : "",
  };
}

export function nameDrafts(names: EntityName[]): NameDraft[] {
  return names.map((n) => ({
    rowId: n.id,
    name: n.name,
    secret: n.secret,
    start: boundDraft(n.start),
    end: boundDraft(n.end),
  }));
}

/**
 * A bound as the API takes it. A custom-calendar date sends its value only;
 * the API writes the label from the world's prefix and suffix.
 */
function boundInput(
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

export function nameInputs(
  drafts: NameDraft[],
  mode: TimelineMode,
): EntityNameInput[] {
  return drafts.map((d) => ({
    ...(!d.rowId.startsWith(NEW_ROW_PREFIX) && { id: d.rowId }),
    name: d.name.trim(),
    secret: d.secret,
    start: boundInput(d.start, mode),
    end: boundInput(d.end, mode),
  }));
}

function validateDrafts(drafts: NameDraft[]): string | null {
  if (drafts.some((d) => !d.name.trim())) {
    return "Enter each other name, or remove the empty row.";
  }
  return null;
}

/**
 * The old addresses the public wiki would follow to the page with the names
 * as edited, in the order given. The API answers for the saved names (each
 * slug's `public`); an address whose old name the edits make secret, or stop
 * being secret, flips that answer, by the rule the API applies
 * (formerNameIsSecret). Other addresses keep the API's answer.
 */
function publicOldAddresses(
  formerSlugs: readonly FormerSlug[],
  savedNames: readonly EntityName[],
  drafts: readonly NameDraft[],
): string[] {
  const secretNames = (names: readonly { name: string; secret: boolean }[]) =>
    names.filter((n) => n.secret).map((n) => n.name);
  const savedSecret = secretNames(savedNames);
  const editedSecret = secretNames(drafts);
  return formerSlugs
    .filter((former) => {
      const hiddenNow = formerNameIsSecret(former.name, savedSecret);
      const hiddenAfter = formerNameIsSecret(former.name, editedSecret);
      return hiddenNow === hiddenAfter ? former.public : !hiddenAfter;
    })
    .map((former) => former.slug);
}

let nextRowId = 0;
function newRowId(): string {
  nextRowId += 1;
  return `${NEW_ROW_PREFIX}${nextRowId}`;
}

/**
 * An entity's other names under its title, with their own Edit button.
 * Saving sends the whole list in order; secret names are marked here and
 * never shown on the public wiki.
 */
export function NamesSection({
  projectSlug,
  names,
  formerSlugs,
  draftKey,
  onSave,
  className,
}: {
  projectSlug: string;
  names: EntityName[];
  /**
   * Old slugs that still lead to the entity. The editor notes those the
   * public wiki follows on each secret name, since such an address can lead
   * a reader from the old name to the page the secret name belongs to.
   */
  formerSlugs: FormerSlug[];
  /** From sectionDraftKey. */
  draftKey: string;
  onSave: (names: EntityNameInput[]) => Promise<void>;
  className?: string;
}) {
  const [mode, setMode] = useState<TimelineMode>("standard");
  const section = useSectionEdit<NameDraft[]>({
    draftKey,
    initial: nameDrafts(names),
    validate: validateDrafts,
    onSave: (drafts) => onSave(nameInputs(drafts, mode)),
  });

  if (section.editing) {
    return (
      <div className={className}>
        <SectionForm section={section} className="max-w-3xl">
          <NamesEditor
            projectSlug={projectSlug}
            oldAddresses={publicOldAddresses(
              formerSlugs,
              names,
              section.values,
            )}
            drafts={section.values}
            onChange={section.setValues}
            onModeLoaded={setMode}
          />
        </SectionForm>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-wrap items-baseline gap-x-2", className)}>
      {names.length > 0 ? (
        <p className="min-w-0 text-sm leading-relaxed">
          <span className="text-muted-foreground">Also known as </span>
          {names.map((name, index) => {
            const period = namePeriod(name);
            return (
              <span key={name.id}>
                <span className="font-medium">{name.name}</span>
                {period && (
                  <span className="text-muted-foreground"> ({period})</span>
                )}
                {name.secret && (
                  <span className="ml-1.5 inline-flex items-center gap-1 rounded-full border px-1.5 py-px align-[0.1em] text-[0.7rem] text-muted-foreground">
                    <Lock aria-hidden className="size-2.5" />
                    Secret
                  </span>
                )}
                {index < names.length - 1 && (
                  <span className="text-muted-foreground">, </span>
                )}
              </span>
            );
          })}
        </p>
      ) : (
        <span className="text-xs text-muted-foreground">No other names</span>
      )}
      <SectionEditButton section={section} label="other names" />
    </div>
  );
}

function NamesEditor({
  projectSlug,
  oldAddresses,
  drafts,
  onChange,
  onModeLoaded,
}: {
  projectSlug: string;
  /** Old slugs the public wiki follows with the names as edited. */
  oldAddresses: string[];
  drafts: NameDraft[];
  onChange: (drafts: NameDraft[]) => void;
  onModeLoaded: (mode: TimelineMode) => void;
}) {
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
        const loadedMode = timelineMode(config);
        setEvents(loadedEvents);
        setMode(loadedMode);
        onModeLoaded(loadedMode);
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
  }, [projectSlug, onModeLoaded]);

  const update = (index: number, patch: Partial<NameDraft>) =>
    onChange(drafts.map((d, i) => (i === index ? { ...d, ...patch } : d)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...drafts];
    const [row] = next.splice(index, 1);
    next.splice(index + by, 0, row!);
    onChange(next);
  };

  return (
    <div className="space-y-3">
      {drafts.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No other names yet. Add aliases, titles, or former names; references
          and search find the entity by any of them.
        </p>
      )}
      <ol className="space-y-3">
        {drafts.map((draft, index) => (
          <NameRow
            key={draft.rowId}
            draft={draft}
            index={index}
            count={drafts.length}
            events={events}
            mode={mode}
            oldAddresses={oldAddresses}
            onChange={(patch) => update(index, patch)}
            onMove={(by) => move(index, by)}
            onRemove={() => onChange(drafts.filter((_, i) => i !== index))}
          />
        ))}
      </ol>
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          onChange([
            ...drafts,
            {
              rowId: newRowId(),
              name: "",
              secret: false,
              start: OPEN,
              end: OPEN,
            },
          ])
        }
      >
        <Plus />
        Add name
      </Button>
      {loadError && (
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
      )}
    </div>
  );
}

function NameRow({
  draft,
  index,
  count,
  events,
  mode,
  oldAddresses,
  onChange,
  onMove,
  onRemove,
}: {
  draft: NameDraft;
  index: number;
  count: number;
  events: TimelineEvent[];
  mode: TimelineMode | null;
  oldAddresses: string[];
  onChange: (patch: Partial<NameDraft>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const id = (part: string) => `other-name-${draft.rowId}-${part}`;
  const label = draft.name.trim() || "without text";

  return (
    <li className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[12rem] flex-1 space-y-1">
          <Label htmlFor={id("name")} className="text-xs">
            Name
          </Label>
          <Input
            id={id("name")}
            value={draft.name}
            maxLength={100}
            onChange={(e) => onChange({ name: e.target.value })}
            placeholder="Alias, title, or former name"
          />
        </div>
        <label
          htmlFor={id("secret")}
          className="flex h-9 items-center gap-2 text-sm"
        >
          <input
            id={id("secret")}
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={draft.secret}
            onChange={(e) => onChange({ secret: e.target.checked })}
          />
          <Lock aria-hidden className="size-3.5 text-muted-foreground" />
          Secret
        </label>
        <div className="flex h-9 items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Move other name ${label} up`}
            className="h-7 w-7 text-muted-foreground"
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ArrowUp className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Move other name ${label} down`}
            className="h-7 w-7 text-muted-foreground"
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          >
            <ArrowDown className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Remove other name ${label}`}
            className="h-7 w-7 text-muted-foreground hover:text-destructive"
            onClick={onRemove}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <BoundField
          id={id("start")}
          label="From"
          bound={draft.start}
          events={events}
          mode={mode}
          onChange={(start) => onChange({ start })}
        />
        <BoundField
          id={id("end")}
          label="Until"
          bound={draft.end}
          events={events}
          mode={mode}
          onChange={(end) => onChange({ end })}
        />
      </div>
      {draft.secret &&
        oldAddresses.map((slug) => (
          <p key={slug} className="text-xs text-muted-foreground">
            The old address /{slug} still leads to this page.
          </p>
        ))}
    </li>
  );
}

/** One end of a name's period: open, a timeline event, or a date. */
function BoundField({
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
