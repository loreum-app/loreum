/**
 * Undo and redo stacks for an editor that saves each change as one history
 * entry. A change is undone through the project history
 * (POST /history/:id/undo). History has no redo, so redoing a change makes it
 * again, which records a new entry to undo.
 */
export interface UndoStacks<Change> {
  /** Changes that can be undone, the latest last. */
  done: Change[];
  /** Undone changes that can be redone, the latest undone last. */
  undone: Change[];
}

/** How many changes an editor remembers. */
export const UNDO_LIMIT = 100;

/** Records a new change. A new change discards what could be redone. */
export function recordChange<Change>(
  stacks: UndoStacks<Change>,
  change: Change,
): UndoStacks<Change> {
  return { done: [...stacks.done, change].slice(-UNDO_LIMIT), undone: [] };
}

/** Moves the latest change to the redo stack, after it was undone. */
export function markUndone<Change>(
  stacks: UndoStacks<Change>,
): UndoStacks<Change> {
  const change = stacks.done.at(-1);
  if (change === undefined) return stacks;
  return {
    done: stacks.done.slice(0, -1),
    undone: [...stacks.undone, change],
  };
}

/**
 * Moves the latest undone change back to the done stack, after it was made
 * again as `redone` (which records a new history entry). `update` rewrites
 * the other changes when redoing one changed what they refer to.
 */
export function markRedone<Change>(
  stacks: UndoStacks<Change>,
  redone: Change,
  update: (change: Change) => Change = (change) => change,
): UndoStacks<Change> {
  if (stacks.undone.length === 0) return stacks;
  return {
    done: [...stacks.done.map(update), redone].slice(-UNDO_LIMIT),
    undone: stacks.undone.slice(0, -1).map(update),
  };
}

/** Forgets the latest change, after undoing it failed (history refused it). */
export function dropLatestDone<Change>(
  stacks: UndoStacks<Change>,
): UndoStacks<Change> {
  return { ...stacks, done: stacks.done.slice(0, -1) };
}

/** Forgets the latest undone change, after redoing it failed. */
export function dropLatestUndone<Change>(
  stacks: UndoStacks<Change>,
): UndoStacks<Change> {
  return { ...stacks, undone: stacks.undone.slice(0, -1) };
}
