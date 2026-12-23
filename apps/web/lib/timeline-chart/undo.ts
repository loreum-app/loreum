/**
 * The chart's undo and redo stacks. Each change made on the chart is undone
 * through the project history (POST /history/:id/undo with the entry the
 * change recorded), which also reverts any era growth the change caused. An
 * era move records one entry for the era and all its events.
 * History has no redo, so redoing a change makes it again, which records a
 * new entry to undo.
 */

import {
  markRedone as markRedoneIn,
  type UndoStacks as Stacks,
} from "@/lib/undo-stacks";
import type { EraShiftRequest } from "./era-shift";

export {
  UNDO_LIMIT,
  dropLatestDone,
  dropLatestUndone,
  markUndone,
  recordChange,
} from "@/lib/undo-stacks";

/** The fields a create sends, kept to make the event again on redo. */
export type EventFields = Record<string, unknown>;

export type ChartChange =
  | {
      kind: "create";
      eventId: string;
      historyEntryId: string;
      fields: EventFields;
    }
  | {
      kind: "update";
      eventId: string;
      historyEntryId: string;
      /** The update as sent, made again on redo. */
      patch: EventFields;
    }
  | { kind: "delete"; eventId: string; historyEntryId: string }
  | {
      kind: "shiftEra";
      eraId: string;
      historyEntryId: string;
      /** The shift as sent, made again on redo. */
      shift: EraShiftRequest;
    };

export type UndoStacks = Stacks<ChartChange>;

export const EMPTY_STACKS: UndoStacks = { done: [], undone: [] };

/**
 * Moves the latest undone change back to the done stack, after it was made
 * again as `redone` (which records a new history entry). Redoing a create
 * makes a new event, so later changes to the old event are pointed at it.
 */
export function markRedone(
  stacks: UndoStacks,
  redone: ChartChange,
): UndoStacks {
  const original = stacks.undone.at(-1);
  if (!original) return stacks;
  return markRedoneIn(stacks, redone, (change) =>
    original.kind === "create" &&
    redone.kind === "create" &&
    change.kind !== "shiftEra" &&
    change.eventId === original.eventId
      ? { ...change, eventId: redone.eventId }
      : change,
  );
}
