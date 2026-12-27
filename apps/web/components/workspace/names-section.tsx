"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Lock, Plus, Trash2 } from "lucide-react";
import { formerNameIsSecret } from "@loreum/references";
import type {
  EntityName,
  EntityNameInput,
  FormerSlug,
  TimelineEvent,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { WhoKnows } from "@/components/knowledge/who-knows";
import { namePeriod } from "@/lib/entity-names";
import { knowledgeToSave, type KnowledgeDraft } from "@/lib/knowledge";
import type { ChartCalendar } from "@/lib/timeline-chart/calendar";
import type { TimelineMode } from "@/lib/timeline-dates";
import {
  BoundField,
  boundDraft,
  boundInput,
  OPEN,
  boundsProblem,
  usePeriodTimeline,
  boundDraftText,
  type BoundDraft,
} from "./period-bound-field";
import { SectionEditButton, SectionForm, useSectionEdit } from "./section-edit";
import { SmoothHeight } from "./smooth-height";

export interface NameDraft extends KnowledgeDraft {
  /**
   * Keys the row while it is edited: the stored name's id, sent so a renamed
   * name keeps its row, or `new-N` for a name added in this form.
   */
  rowId: string;
  name: string;
  start: BoundDraft;
  end: BoundDraft;
}

const NEW_ROW_PREFIX = "new-";

export function nameDrafts(names: EntityName[]): NameDraft[] {
  return names.map((n) => ({
    rowId: n.id,
    name: n.name,
    secret: n.secret,
    grants: null,
    start: boundDraft(n.start),
    end: boundDraft(n.end),
  }));
}

export function nameInputs(
  drafts: NameDraft[],
  mode: TimelineMode,
): EntityNameInput[] {
  return drafts.map((d) => ({
    ...(!d.rowId.startsWith(NEW_ROW_PREFIX) && { id: d.rowId }),
    name: d.name.trim(),
    secret: d.secret,
    ...knowledgeToSave(d.grants),
    start: boundInput(d.start, mode),
    end: boundInput(d.end, mode),
  }));
}

function validateDrafts(drafts: NameDraft[]): string | null {
  if (drafts.some((d) => !d.name.trim())) {
    return "Enter each other name, or remove the empty row.";
  }
  return boundsProblem(drafts.flatMap((d) => [d.start, d.end]));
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

/** A name as it reads in a choice between two versions of it. */
function nameText(
  { name, secret, start, end }: NameDraft,
  names: readonly EntityName[],
): string {
  const eventName = (id: string) =>
    names
      .flatMap((saved) => [saved.start, saved.end])
      .find((bound) => bound?.eventId === id)?.eventName ?? undefined;
  return [
    name,
    start.kind !== "open" && `From: ${boundDraftText(start, eventName)}`,
    end.kind !== "open" && `Until: ${boundDraftText(end, eventName)}`,
    secret && "Secret",
  ]
    .filter(Boolean)
    .join("\n");
}

let nextRowId = 0;
function newRowId(): string {
  nextRowId += 1;
  return `${NEW_ROW_PREFIX}${nextRowId}`;
}

/**
 * An entity's other names under its title, with their own Edit button.
 * Saving sends the whole list in order, each name with its changed grants.
 * Secret names are marked here and never shown on the
 * public wiki.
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
    meanwhile: {
      label: (_path, row) => (row as NameDraft).name || "Other name",
      show: (_path, row) =>
        row ? nameText(row as NameDraft, names) : undefined,
    },
    validate: validateDrafts,
    onSave: (drafts) => onSave(nameInputs(drafts, mode)),
  });

  return (
    <SmoothHeight view={section.editing} className={className}>
      {section.editing ? (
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
      ) : (
        <div className="flex flex-wrap items-baseline gap-x-2">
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
            <span className="text-xs text-muted-foreground">
              No other names
            </span>
          )}
          <SectionEditButton section={section} label="other names" />
        </div>
      )}
    </SmoothHeight>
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
  const { events, calendar, mode, loadError } = usePeriodTimeline(projectSlug);
  useEffect(() => {
    if (mode) onModeLoaded(mode);
  }, [mode, onModeLoaded]);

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
            projectSlug={projectSlug}
            draft={draft}
            index={index}
            count={drafts.length}
            events={events}
            calendar={calendar}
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
              grants: null,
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
  projectSlug,
  draft,
  index,
  count,
  events,
  calendar,
  oldAddresses,
  onChange,
  onMove,
  onRemove,
}: {
  projectSlug: string;
  draft: NameDraft;
  index: number;
  count: number;
  events: TimelineEvent[];
  /** The world's calendar; null while it loads. */
  calendar: ChartCalendar | null;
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
        <WhoKnows
          id={id("secret")}
          projectSlug={projectSlug}
          kind="name"
          recordId={draft.rowId.startsWith(NEW_ROW_PREFIX) ? null : draft.rowId}
          about={draft.name.trim() || "this name"}
          value={draft}
          onChange={({ secret, grants }) => onChange({ secret, grants })}
          className="max-w-full"
        />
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
          calendar={calendar}
          onChange={(start) => onChange({ start })}
        />
        <BoundField
          id={id("end")}
          label="Until"
          bound={draft.end}
          events={events}
          calendar={calendar}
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
