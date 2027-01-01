"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sectionsInText } from "@loreum/rich-text/section-markers";
import type {
  Era,
  Significance,
  TimelineEvent,
  SecretSectionInput,
} from "@loreum/types";
import { apiWithHistoryEntry, ApiError } from "@/lib/api";
import { EVENT_NAMES } from "@/lib/live/event-names";
import { expectedFor, useLiveUpdates } from "@/lib/live/live-page";
import { clearRecordDrafts } from "@/lib/drafts";
import { undoHistoryEntry } from "@/lib/history";
import { undoFailureText } from "@/lib/undo-failure";
import { sectionsOf } from "@/lib/text-sections";
import {
  EMPTY_STACKS,
  dropLatestDone,
  dropLatestUndone,
  markRedone,
  markUndone,
  recordChange,
  type ChartChange,
  type UndoStacks,
} from "@/lib/timeline-chart/undo";
import {
  placementPatch,
  type ChartCalendar,
  type EventDatesPatch,
  type Placement,
} from "@/lib/timeline-chart/calendar";
import {
  eraShiftRequest,
  shiftedEraBounds,
  shiftedEventDates,
  type EraShift,
  type EraBounds,
  type EraShiftRequest,
} from "@/lib/timeline-chart/era-shift";

/** A change to an event as the API takes it. An empty `eraSlug` clears the era. */
export type EventUpdate = Partial<
  EventDatesPatch & {
    name: string;
    description: string | null;
    /** The description's secret sections, sent with it. */
    sections: SecretSectionInput[];
    significance: Significance;
    eraSlug: string;
    /** Replaces the entities that take part. */
    entitySlugs: string[];
  }
>;

/** A message shown over the chart, with an optional action ("Undo"). */
export interface ChartNotice {
  id: number;
  message: string;
  tone: "info" | "error";
  action?: { label: string; run: () => void };
  /** Stays until dismissed, for something the person may need to act on. */
  lasting?: boolean;
}

/** What the chart needs to edit a world's timeline. */
export interface TimelineEditing {
  /** The project whose timeline this edits, for keying drafts. */
  projectId: string;
  /** Creates a point or span, saves it, and resolves to the saved event. */
  create: (
    placement: Placement,
    eraId: string | null,
  ) => Promise<TimelineEvent | null>;
  /**
   * Shows the change at once and saves it in order with other changes, as
   * one history entry and one undo step. A failure shows a notice.
   */
  update: (eventId: string, update: EventUpdate) => void;
  /**
   * The same as `update`, for a form that reports its own failure: the
   * promise resolves once the change is saved and rejects with the error
   * when it is not, and no notice is shown.
   */
  save: (eventId: string, update: EventUpdate) => Promise<void>;
  remove: (eventId: string) => void;
  /**
   * Moves an era and all its events by the shift, shows the result at once,
   * and saves it as one change that one undo reverts.
   */
  shiftEra: (eraId: string, shift: EraShift) => void;
  undo: () => void;
  redo: () => void;
  /** While a change is being saved or waits for that. */
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  notice: ChartNotice | null;
  dismissNotice: () => void;
}

interface EditorOptions {
  projectId: string;
  projectSlug: string;
  calendar: ChartCalendar;
  events: TimelineEvent[];
  eras: Era[];
  /** An event as saved (or as shown until its save finishes), with its era's range. */
  onSaved: (event: TimelineEvent) => void;
  onCreated: (event: TimelineEvent) => void;
  onDeleted: (eventId: string) => void;
  /** An era's new range and its moved events, as shown until the move saves and then as saved. */
  onEraShifted: (
    era: Pick<Era, "id"> & EraBounds,
    events: TimelineEvent[],
  ) => void;
  /** Reloads events and eras, after an undo or a failure leaves them unknown. */
  onReload: () => Promise<void>;
}

const NEW_EVENT_NAME = "New event";

interface EraShiftResponse {
  era: Era;
  events: TimelineEvent[];
}

function failure(err: unknown, action: string): string {
  return err instanceof ApiError && err.message
    ? `Couldn't ${action}: ${err.message}`
    : `Couldn't ${action}. Check your connection and try again.`;
}

/**
 * Saves the chart's edits through the timeline API and keeps its undo and
 * redo stacks. Requests run one at a time in the order the edits were made,
 * so a quick move followed by a rename is saved in that order, and undo
 * never overtakes a save.
 */
export function useTimelineEditor(options: EditorOptions): TimelineEditing {
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  const queue = useRef<Promise<void>>(Promise.resolve());
  const [waitingTasks, setWaitingTasks] = useState(0);
  const enqueue = useCallback((task: () => Promise<void>) => {
    setWaitingTasks((count) => count + 1);
    queue.current = queue.current
      .then(task)
      .finally(() => setWaitingTasks((count) => count - 1));
  }, []);

  /**
   * The request body of a change, which the server saves only over the values
   * that the event has in `shown`.
   */
  const live = useLiveUpdates();
  const patchBody = useCallback(
    (change: EventUpdate, shown: TimelineEvent | undefined) =>
      JSON.stringify(
        live && shown
          ? { ...change, ...expectedFor(change, { ...shown }, EVENT_NAMES) }
          : change,
      ),
    [live],
  );

  // Updates sent or waiting, per event, re-applied over each save's response
  // so a response never hides a newer change that is still on its way.
  const pending = useRef(new Map<string, EventUpdate[]>());
  // Those events as the server last returned them, without the updates.
  const stored = useRef(new Map<string, TimelineEvent>());

  const [stacks, setStacksState] = useState<UndoStacks>(EMPTY_STACKS);
  const stacksRef = useRef(stacks);
  const setStacks = useCallback((change: (s: UndoStacks) => UndoStacks) => {
    stacksRef.current = change(stacksRef.current);
    setStacksState(stacksRef.current);
  }, []);

  const [notice, setNotice] = useState<ChartNotice | null>(null);
  const noticeId = useRef(0);
  const notify = useCallback((next: Omit<ChartNotice, "id">) => {
    noticeId.current += 1;
    setNotice({ ...next, id: noticeId.current });
  }, []);

  /** An event with updates applied, as the chart shows it before the save returns. */
  const applyUpdates = useCallback(
    (event: TimelineEvent, updates: EventUpdate[]): TimelineEvent => {
      let next = event;
      for (const { eraSlug, entitySlugs, sections, ...fields } of updates) {
        next = { ...next, ...fields };
        if (sections !== undefined) {
          const stored = sectionsOf(next) ?? [];
          // The update also names the sections it deletes.
          const kept = sectionsInText(next.description ?? "", sections);
          const shown = kept.map((section) => ({
            ...section,
            grantCount:
              stored.find((s) => s.id === section.id)?.grantCount ?? null,
          }));
          next = Object.assign({}, next, { sections: shown });
        }
        // Removed entities go at once; added ones show when the save
        // returns them, since a slug alone doesn't give an entity's name.
        if (entitySlugs !== undefined) {
          next = {
            ...next,
            entities: next.entities.filter((link) =>
              entitySlugs.includes(link.entity.slug),
            ),
          };
        }
        if (eraSlug !== undefined) {
          const era = latest.current.eras.find((e) => e.slug === eraSlug);
          next = {
            ...next,
            eraId: era?.id ?? null,
            era: era
              ? {
                  id: era.id,
                  name: era.name,
                  slug: era.slug,
                  color: era.color,
                  startDate: era.startDate,
                  endDate: era.endDate,
                }
              : null,
          };
        }
      }
      return next;
    },
    [],
  );

  const save = useCallback(
    (eventId: string, change: EventUpdate) =>
      new Promise<void>((resolve, reject) => {
        const current = latest.current.events.find((e) => e.id === eventId);
        if (!current) {
          reject(new ApiError(404, null, "Someone deleted this event."));
          return;
        }
        if (Object.keys(change).length === 0) {
          resolve();
          return;
        }
        const before = pending.current.get(eventId) ?? [];
        if (before.length === 0) stored.current.set(eventId, current);
        const waiting = [...before, change];
        pending.current.set(eventId, waiting);
        // Updates hold whole field values, so applying one twice is harmless.
        latest.current.onSaved(applyUpdates(current, waiting));

        enqueue(async () => {
          const { projectSlug } = latest.current;
          try {
            const { data, historyEntryId } =
              await apiWithHistoryEntry<TimelineEvent>(
                `/projects/${projectSlug}/timeline/${eventId}`,
                {
                  method: "PATCH",
                  body: patchBody(change, stored.current.get(eventId)),
                },
              );
            stored.current.set(eventId, data);
            const rest = (pending.current.get(eventId) ?? []).slice(1);
            pending.current.set(eventId, rest);
            latest.current.onSaved(applyUpdates(data, rest));
            if (historyEntryId) {
              setStacks((s) =>
                recordChange(s, {
                  kind: "update",
                  eventId,
                  historyEntryId,
                  patch: change,
                }),
              );
            }
            resolve();
          } catch (err) {
            pending.current.delete(eventId);
            // The page shows the change as saved, and the reload can fail too.
            // A form would then find nothing left to save.
            const unchanged = stored.current.get(eventId);
            if (unchanged) latest.current.onSaved(unchanged);
            // A form merges with what the page shows, so that comes first.
            await latest.current.onReload();
            reject(err);
          }
        });
      }),
    [applyUpdates, enqueue, patchBody, setStacks],
  );

  const update = useCallback(
    (eventId: string, change: EventUpdate) => {
      const name =
        latest.current.events.find((e) => e.id === eventId)?.name ?? "";
      save(eventId, change).catch((err: unknown) => {
        notify({ tone: "error", message: failure(err, `save "${name}"`) });
      });
    },
    [notify, save],
  );

  const create = useCallback(
    (placement: Placement, eraId: string | null) =>
      new Promise<TimelineEvent | null>((resolve) => {
        enqueue(async () => {
          const { projectSlug, calendar, eras } = latest.current;
          const era = eras.find((e) => e.id === eraId);
          const fields = {
            name: NEW_EVENT_NAME,
            significance: "moderate",
            ...(era && { eraSlug: era.slug }),
            ...placementPatch(placement, calendar),
          };
          try {
            const { data, historyEntryId } =
              await apiWithHistoryEntry<TimelineEvent>(
                `/projects/${projectSlug}/timeline`,
                { method: "POST", body: JSON.stringify(fields) },
              );
            latest.current.onCreated(data);
            if (historyEntryId) {
              setStacks((s) =>
                recordChange(s, {
                  kind: "create",
                  eventId: data.id,
                  historyEntryId,
                  fields,
                }),
              );
            }
            resolve(data);
          } catch (err) {
            notify({ tone: "error", message: failure(err, "add the event") });
            resolve(null);
          }
        });
      }),
    [enqueue, notify, setStacks],
  );

  const undo = useCallback(() => {
    enqueue(async () => {
      const change = stacksRef.current.done.at(-1);
      if (!change) return;
      try {
        const notices = await undoHistoryEntry(
          latest.current.projectSlug,
          change.historyEntryId,
        );
        setStacks(markUndone);
        notify({
          tone: "info",
          message: ["Undone.", ...notices].join(" "),
          lasting: notices.length > 0,
        });
      } catch (err) {
        setStacks(dropLatestDone);
        notify({
          tone: "error",
          message: undoFailureText(err, "Couldn't undo that change: "),
        });
      }
      await latest.current.onReload();
    });
  }, [enqueue, notify, setStacks]);

  const remove = useCallback(
    (eventId: string) => {
      const current = latest.current.events.find((e) => e.id === eventId);
      if (!current) return;
      latest.current.onDeleted(eventId);
      enqueue(async () => {
        try {
          const { historyEntryId } = await apiWithHistoryEntry<void>(
            `/projects/${latest.current.projectSlug}/timeline/${eventId}`,
            { method: "DELETE" },
          );
          clearRecordDrafts([eventId]);
          if (historyEntryId) {
            setStacks((s) =>
              recordChange(s, { kind: "delete", eventId, historyEntryId }),
            );
          }
          notify({
            tone: "info",
            message: "Deleted.",
            action: historyEntryId ? { label: "Undo", run: undo } : undefined,
          });
        } catch (err) {
          notify({
            tone: "error",
            message: failure(err, `delete "${current.name}"`),
          });
          await latest.current.onReload();
        }
      });
    },
    [enqueue, notify, setStacks, undo],
  );

  /**
   * Sends an era move and shows its result. The era is looked up when the
   * request runs, so a rename saved just before it doesn't break the address.
   * Updates to its events that are still waiting are applied over the
   * response, as an update's own response does.
   */
  const sendEraShift = useCallback(
    async (eraId: string, request: EraShiftRequest) => {
      const { projectSlug, eras } = latest.current;
      const era = eras.find((e) => e.id === eraId);
      if (!era) throw new Error("That era no longer exists.");
      const { data, historyEntryId } =
        await apiWithHistoryEntry<EraShiftResponse>(
          `/projects/${projectSlug}/timeline/eras/${era.slug}/shift`,
          { method: "POST", body: JSON.stringify(request) },
        );
      latest.current.onEraShifted(
        data.era,
        data.events.map((event) =>
          applyUpdates(event, pending.current.get(event.id) ?? []),
        ),
      );
      return historyEntryId;
    },
    [applyUpdates],
  );

  const shiftEra = useCallback(
    (eraId: string, shift: EraShift) => {
      const { eras, events, calendar } = latest.current;
      const era = eras.find((e) => e.id === eraId);
      if (!era || shift.amount === 0) return;
      const bounds = shiftedEraBounds(era, shift, calendar);
      latest.current.onEraShifted(
        { id: era.id, ...bounds },
        events
          .filter((event) => (event.eraId ?? event.era?.id) === eraId)
          .map((event) => ({
            ...event,
            ...shiftedEventDates(event, shift, calendar),
            era: event.era && { ...event.era, ...bounds },
          })),
      );
      const request = eraShiftRequest(shift);
      enqueue(async () => {
        try {
          const historyEntryId = await sendEraShift(eraId, request);
          if (historyEntryId) {
            setStacks((s) =>
              recordChange(s, {
                kind: "shiftEra",
                eraId,
                historyEntryId,
                shift: request,
              }),
            );
          }
        } catch (err) {
          notify({
            tone: "error",
            message: failure(err, `move "${era.name}"`),
          });
          await latest.current.onReload();
        }
      });
    },
    [enqueue, notify, sendEraShift, setStacks],
  );

  /** Makes an undone change again; history records it as a new entry. */
  const redoChange = useCallback(
    async (change: ChartChange): Promise<ChartChange> => {
      const { projectSlug } = latest.current;
      const base = `/projects/${projectSlug}/timeline`;
      switch (change.kind) {
        case "update": {
          const { data, historyEntryId } =
            await apiWithHistoryEntry<TimelineEvent>(
              `${base}/${change.eventId}`,
              {
                method: "PATCH",
                body: patchBody(
                  change.patch,
                  latest.current.events.find((e) => e.id === change.eventId),
                ),
              },
            );
          latest.current.onSaved(data);
          return { ...change, historyEntryId: historyEntryId ?? "" };
        }
        case "delete": {
          const { historyEntryId } = await apiWithHistoryEntry<void>(
            `${base}/${change.eventId}`,
            { method: "DELETE" },
          );
          clearRecordDrafts([change.eventId]);
          latest.current.onDeleted(change.eventId);
          return { ...change, historyEntryId: historyEntryId ?? "" };
        }
        case "create": {
          const { data, historyEntryId } =
            await apiWithHistoryEntry<TimelineEvent>(base, {
              method: "POST",
              body: JSON.stringify(change.fields),
            });
          latest.current.onCreated(data);
          return {
            ...change,
            eventId: data.id,
            historyEntryId: historyEntryId ?? "",
          };
        }
        case "shiftEra": {
          const historyEntryId = await sendEraShift(change.eraId, change.shift);
          return { ...change, historyEntryId: historyEntryId ?? "" };
        }
      }
    },
    [patchBody, sendEraShift],
  );

  const redo = useCallback(() => {
    enqueue(async () => {
      const change = stacksRef.current.undone.at(-1);
      if (!change) return;
      try {
        const redone = await redoChange(change);
        setStacks((s) =>
          redone.historyEntryId ? markRedone(s, redone) : dropLatestUndone(s),
        );
        notify({ tone: "info", message: "Redone." });
      } catch (err) {
        setStacks(dropLatestUndone);
        notify({ tone: "error", message: failure(err, "redo that change") });
        await latest.current.onReload();
      }
    });
  }, [enqueue, notify, redoChange, setStacks]);

  const dismissNotice = useCallback(() => setNotice(null), []);

  return {
    projectId: options.projectId,
    create,
    update,
    save,
    remove,
    shiftEra,
    undo,
    redo,
    saving: waitingTasks > 0,
    canUndo: stacks.done.length > 0,
    canRedo: stacks.undone.length > 0,
    notice,
    dismissNotice,
  };
}
