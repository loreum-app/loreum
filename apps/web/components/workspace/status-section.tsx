"use client";

import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CircleAlert,
  Lock,
  Plus,
  Trash2,
} from "lucide-react";
import type {
  EntityStatusChange,
  EntityStatusInput,
  TimelineEvent,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Label } from "@loreum/ui/label";
import { WhoKnows } from "@/components/knowledge/who-knows";
import { eventDateText } from "@/lib/timeline-dates";
import { api, ApiError } from "@/lib/api";
import { knowledgeToSave, type KnowledgeDraft } from "@/lib/knowledge";
import { SignalPanel } from "@/components/signal-panel";
import { useWorldReadOnly } from "@/lib/project-context";
import { SuggestedValuePicker } from "@/components/fields/suggested-value-picker";
import { EventPicker } from "./event-picker";
import { SectionEditButton, SectionForm, useSectionEdit } from "./section-edit";
import { SmoothHeight } from "./smooth-height";

/** One status change as the form holds it. */
export interface StatusDraft extends KnowledgeDraft {
  /**
   * Keys the row while it is edited: the stored change's id, or `new-N` for
   * a row added in this form.
   */
  rowId: string;
  status: string;
  /** The chosen event, or "" for none yet. */
  eventId: string;
  /**
   * For a change whose event was deleted: its id, so saving without a new
   * event keeps it and the date it kept. Null for every other row.
   */
  keepId: string | null;
  /** The date a change whose event was deleted kept, for display. */
  keptDate: string | null;
}

export function statusDrafts(statuses: EntityStatusChange[]): StatusDraft[] {
  return statuses.map((change) => ({
    rowId: change.id,
    status: change.status,
    eventId: change.eventId ?? "",
    secret: change.secret,
    grants: null,
    keepId: change.needsEvent ? change.id : null,
    keptDate: change.needsEvent ? eventDateText(change) : null,
  }));
}

const NEW_ROW_PREFIX = "new-";

/**
 * The list as the API takes it, in the form's order. Stored changes are sent
 * by id, so they keep their ids (an undo of an event delete links changes
 * again by id), and a change sent without an event stays where it is.
 */
export function statusInputs(drafts: StatusDraft[]): EntityStatusInput[] {
  return drafts.map((draft) => {
    const input: EntityStatusInput = {
      status: draft.status.trim(),
      secret: draft.secret,
      ...knowledgeToSave(draft.grants),
    };
    if (!draft.rowId.startsWith(NEW_ROW_PREFIX)) input.id = draft.rowId;
    if (draft.eventId) input.eventId = draft.eventId;
    return input;
  });
}

function validateDrafts(drafts: StatusDraft[]): string | null {
  if (drafts.some((d) => !d.status.trim())) {
    return "Enter a status for each row, or remove the empty row.";
  }
  if (drafts.some((d) => !d.eventId && !d.keepId)) {
    return "Choose the event where each status takes effect.";
  }
  return null;
}

/**
 * The index of the row that shares this row's event and comes just before
 * (by -1) or after (by 1) it in the list, or null when there is none. Only
 * changes at the same event have an order of their own: the others are
 * ordered by their events' dates.
 */
export function sameEventNeighbor(
  drafts: StatusDraft[],
  index: number,
  by: -1 | 1,
): number | null {
  const eventId = drafts[index]?.eventId;
  if (!eventId) return null;
  for (let i = index + by; i >= 0 && i < drafts.length; i += by) {
    if (drafts[i]!.eventId === eventId) return i;
  }
  return null;
}

/** A status change as it reads in a choice between two versions of it. */
function statusText(
  { status, eventId, keptDate, secret }: StatusDraft,
  statuses: readonly EntityStatusChange[],
): string {
  const event = statuses.find((change) => change.eventId === eventId);
  return [
    status,
    eventId ? `At: ${event?.eventName ?? "Another event"}` : keptDate,
    secret && "Secret",
  ]
    .filter(Boolean)
    .join("\n");
}

let nextRowId = 0;
function newDraft(status = ""): StatusDraft {
  nextRowId += 1;
  return {
    rowId: `${NEW_ROW_PREFIX}${nextRowId}`,
    status,
    eventId: "",
    secret: false,
    grants: null,
    keepId: null,
    keptDate: null,
  };
}

/**
 * An entity's status changes in timeline order, each at the event where it
 * takes effect, with their own Edit button. `oldStatus` is the label of the
 * deprecated status field, shown with a prompt to connect it to an event
 * until a status change with that label exists.
 */
export function StatusSection({
  projectSlug,
  statuses,
  oldStatus,
  draftKey,
  onSave,
}: {
  projectSlug: string;
  statuses: EntityStatusChange[];
  oldStatus?: string | null;
  /** From sectionDraftKey. */
  draftKey: string;
  onSave: (statuses: EntityStatusInput[]) => Promise<void>;
}) {
  const section = useSectionEdit<StatusDraft[]>({
    draftKey,
    initial: statusDrafts(statuses),
    meanwhile: {
      label: (_path, row) => (row as StatusDraft).status || "Status",
      show: (_path, row) =>
        row ? statusText(row as StatusDraft, statuses) : undefined,
    },
    validate: validateDrafts,
    onSave: (drafts) => onSave(statusInputs(drafts)),
  });
  const readOnly = useWorldReadOnly();
  const unconnectedOldStatus =
    oldStatus &&
    !statuses.some(
      (change) => change.status.toLowerCase() === oldStatus.toLowerCase(),
    )
      ? oldStatus
      : null;

  const connectOldStatus = (status: string) => {
    section.open();
    section.setValues((current) => [...current, newDraft(status)]);
  };

  return (
    <SignalPanel
      label="Status"
      action={<SectionEditButton section={section} label="status changes" />}
    >
      <SmoothHeight view={section.editing}>
        {section.editing ? (
          <SectionForm section={section} footerClassName="-mt-1 px-4 pb-4">
            <StatusEditor
              projectSlug={projectSlug}
              drafts={section.values}
              onChange={section.setValues}
            />
          </SectionForm>
        ) : (
          <div className="space-y-3 p-4">
            {statuses.length > 0 ? (
              <ol className="space-y-2 text-sm">
                {statuses.map((change) => (
                  <li key={change.id}>
                    <p className="font-medium">
                      {change.status}
                      {change.secret && <SecretBadge />}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {change.needsEvent ? (
                        <span className="inline-flex items-center gap-1 text-warning">
                          <CircleAlert aria-hidden className="size-3" />
                          {change.eventDate
                            ? `${eventDateText(change)}. Its event was deleted; choose a new one.`
                            : "Its event was deleted; choose a new one."}
                        </span>
                      ) : (
                        <>
                          {change.eventName}
                          {change.eventDate && (
                            <span className="font-mono">
                              {" "}
                              {eventDateText(change)}
                            </span>
                          )}
                        </>
                      )}
                    </p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted-foreground">
                No status changes yet.
              </p>
            )}
            {unconnectedOldStatus && (
              <div className="rounded-lg border border-dashed p-3 text-sm">
                <p>
                  Old status:{" "}
                  <span className="font-medium">{unconnectedOldStatus}</span>
                </p>
                {!readOnly && (
                  <>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Statuses now take effect at a timeline event. Connect this
                      one to an event so it shows on the wiki.
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-2"
                      onClick={() => connectOldStatus(unconnectedOldStatus)}
                    >
                      Connect to an event
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </SmoothHeight>
    </SignalPanel>
  );
}

function SecretBadge() {
  return (
    <span className="ml-1.5 inline-flex items-center gap-1 rounded-full border px-1.5 py-px align-[0.1em] text-[0.7rem] font-normal text-muted-foreground">
      <Lock aria-hidden className="size-2.5" />
      Secret
    </span>
  );
}

function StatusEditor({
  projectSlug,
  drafts,
  onChange,
}: {
  projectSlug: string;
  drafts: StatusDraft[];
  onChange: (drafts: StatusDraft[]) => void;
}) {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    Promise.all([
      api<TimelineEvent[]>(`/projects/${projectSlug}/timeline`),
      api<string[]>(`/projects/${projectSlug}/status-labels`),
    ])
      .then(([loadedEvents, loadedLabels]) => {
        if (stale) return;
        setEvents(loadedEvents);
        setLabels(loadedLabels);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setLoadError(
          err instanceof ApiError
            ? `Couldn't load the timeline: ${err.message}`
            : "Couldn't load the timeline",
        );
      });
    return () => {
      stale = true;
    };
  }, [projectSlug]);

  const update = (index: number, patch: Partial<StatusDraft>) =>
    onChange(drafts.map((d, i) => (i === index ? { ...d, ...patch } : d)));
  const options = labels.map((label) => ({ value: label, label }));
  // Swaps a row with the next change at the same event, which changes the
  // order they are sent in and so their stored position.
  const move = (index: number, by: -1 | 1) => {
    const other = sameEventNeighbor(drafts, index, by);
    if (other === null) return;
    const next = [...drafts];
    [next[index], next[other]] = [next[other]!, next[index]!];
    onChange(next);
  };

  return (
    <div className="space-y-3 p-4">
      {drafts.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No status changes yet. Each status takes effect at a timeline event
          and holds until the next one.
        </p>
      )}
      <ol className="space-y-3">
        {drafts.map((draft, index) => {
          const id = (part: string) => `status-${draft.rowId}-${part}`;
          const label = draft.status.trim() || "without text";
          const sharesEvent =
            sameEventNeighbor(drafts, index, -1) !== null ||
            sameEventNeighbor(drafts, index, 1) !== null;
          return (
            <li key={draft.rowId} className="space-y-2 rounded-lg border p-3">
              <div className="space-y-1">
                <Label htmlFor={id("status")} className="text-xs">
                  Status
                </Label>
                <SuggestedValuePicker
                  id={id("status")}
                  label="Status"
                  options={options}
                  value={draft.status}
                  onValueChange={(status) => update(index, { status })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={id("event")} className="text-xs">
                  Takes effect at
                </Label>
                <EventPicker
                  id={id("event")}
                  events={events}
                  value={draft.eventId}
                  onValueChange={(eventId) => update(index, { eventId })}
                />
                {!draft.eventId && draft.keepId && (
                  <p className="text-xs text-warning">
                    Its event was deleted
                    {draft.keptDate ? ` (it was at ${draft.keptDate})` : ""}.
                    Choose a new one.
                  </p>
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <WhoKnows
                  id={id("secret")}
                  projectSlug={projectSlug}
                  kind="status"
                  recordId={
                    draft.rowId.startsWith(NEW_ROW_PREFIX) ? null : draft.rowId
                  }
                  about={`the status ${label}`}
                  value={draft}
                  onChange={({ secret, grants }) =>
                    update(index, { secret, grants })
                  }
                />
                <div className="flex items-center gap-0.5">
                  {sharesEvent && (
                    <>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Move status ${label} earlier at this event`}
                        className="h-7 w-7 text-muted-foreground"
                        disabled={sameEventNeighbor(drafts, index, -1) === null}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Move status ${label} later at this event`}
                        className="h-7 w-7 text-muted-foreground"
                        disabled={sameEventNeighbor(drafts, index, 1) === null}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown className="h-4 w-4" />
                      </Button>
                    </>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove status ${label}`}
                    className="h-7 w-7 text-muted-foreground hover:text-destructive"
                    onClick={() =>
                      onChange(drafts.filter((_, i) => i !== index))
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <Button
        variant="outline"
        size="sm"
        onClick={() => onChange([...drafts, newDraft()])}
      >
        <Plus />
        Add status
      </Button>
      {loadError && (
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
      )}
    </div>
  );
}
