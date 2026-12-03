/**
 * The chart's undo and redo stacks. Each change made on the chart is undone
 * through the project history (POST /history/:id/undo with the entry the
 * change recorded), which also reverts any era growth the change caused. An
 * era move records one entry for the era and all its events.
 * History has no redo, so redoing a change makes it again, which records a
 * new entry to undo.
 */

import type { EraShiftRequest } from "./era-shift";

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

export interface UndoStacks {
  /** Changes that can be undone, the latest last. */
  done: ChartChange[];
  /** Undone changes that can be redone, the latest undone last. */
  undone: ChartChange[];
}

export const EMPTY_STACKS: UndoStacks = { done: [], undone: [] };

/** How many changes the chart remembers. */
export const UNDO_LIMIT = 100;

/** Records a new change. A new change discards what could be redone. */
export function recordChange(
  stacks: UndoStacks,
  change: ChartChange,
): UndoStacks {
  return { done: [...stacks.done, change].slice(-UNDO_LIMIT), undone: [] };
}

/** Moves the latest change to the redo stack, after it was undone. */
export function markUndone(stacks: UndoStacks): UndoStacks {
  const change = stacks.done.at(-1);
  if (!change) return stacks;
  return {
    done: stacks.done.slice(0, -1),
    undone: [...stacks.undone, change],
  };
}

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
  const renamed = (change: ChartChange): ChartChange =>
    original.kind === "create" &&
    redone.kind === "create" &&
    change.kind !== "shiftEra" &&
    change.eventId === original.eventId
      ? { ...change, eventId: redone.eventId }
      : change;
  return {
    done: [...stacks.done.map(renamed), redone].slice(-UNDO_LIMIT),
    undone: stacks.undone.slice(0, -1).map(renamed),
  };
}

/** Forgets the latest change, after undoing it failed (history refused it). */
export function dropLatestDone(stacks: UndoStacks): UndoStacks {
  return { ...stacks, done: stacks.done.slice(0, -1) };
}

/** Forgets the latest undone change, after redoing it failed. */
export function dropLatestUndone(stacks: UndoStacks): UndoStacks {
  return { ...stacks, undone: stacks.undone.slice(0, -1) };
}
