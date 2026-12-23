import { ApiError } from "@/lib/api";
import {
  dropLatestDone,
  dropLatestUndone,
  markRedone,
  markUndone,
  recordChange,
  type UndoStacks,
} from "@/lib/undo-stacks";
import { failureMessage } from "./api";
import {
  createdBy,
  remaining,
  usesAny,
  usesMissing,
  withoutSuperseded,
  type ChangeRows,
} from "./change-rows";

/*
 * Saves the changes an editor makes to one quest or conversation. It is kept
 * outside React, so saves finish after the page closes.
 *
 * A change shows at once, and requests run one at a time in the order the
 * changes were made, so undo never overtakes a save. Undo goes through the
 * project history, and redo makes the change again.
 *
 * A change that isn't saved no longer shows, but it is kept until the person
 * saves it again or discards it. When the API refuses a change, only the
 * changes that need it are kept back with it. When no answer comes, every
 * change waiting is. Unsaved changes are also kept in this browser, and are
 * offered on the next visit.
 */

/** A change that isn't saved, or isn't known to be. */
export interface UnsavedChange<Change> {
  change: Change;
  /** Its request was sent, so it may have been saved without an answer. */
  sent: boolean;
}

/** Changes kept back together, and why. */
export interface UnsavedGroup<Change> {
  id: number;
  message: string;
  changes: UnsavedChange<Change>[];
}

export interface QueueNotice {
  id: number;
  message: string;
  tone: "info" | "error";
  /** The notice offers to undo the latest change. */
  canUndo: boolean;
}

export interface QueueStorage<Saved, Change> {
  save: (
    slug: string,
    change: Change,
  ) => Promise<{ data: Saved; historyEntryId: string | null }>;
  undo: (historyEntryId: string) => Promise<unknown>;
  reload: (slug: string) => Promise<Saved>;
  /** Keeps unsaved changes in this browser until they are saved. */
  writeDraft: (changes: UnsavedChange<Change>[]) => void;
  clearDraft: () => void;
}

interface SavedChange<Change> {
  change: Change;
  historyEntryId: string;
  /** The record's address before, when the change gave it another. */
  slugBefore: string | null;
}

export interface QueueSnapshot<Saved, Change> {
  /** The record as the API last returned it. */
  saved: Saved;
  /** Changes shown and not saved yet, oldest first. */
  pending: readonly Change[];
  failed: readonly UnsavedGroup<Change>[];
  notice: QueueNotice | null;
  canUndo: boolean;
  canRedo: boolean;
}

export interface QueueOptions<Saved, Change> {
  saved: Saved;
  rows: ChangeRows<Saved, Change>;
  apply: (record: Saved, change: Change) => Saved;
  /** Why a change can't be made, such as a limit it would pass. */
  refuse: (before: Saved, after: Saved) => string | null;
  storage: QueueStorage<Saved, Change>;
  /** Unsaved changes from an earlier visit. */
  draft?: readonly UnsavedChange<Change>[];
  /** A change being written that wasn't made yet, to keep in the browser. */
  written?: () => Change | null;
  /** Runs once the saved record was replaced, which can remove rows. */
  onReplaced?: () => void;
}

/** How long after the last key an editor saves typed text. */
export const TYPING_PAUSE_MS = 800;

const GONE = "Something these changes are for no longer exists.";
const FROM_LAST_VISIT = "Some changes from your last visit weren't saved.";
const MAYBE_DELETED =
  "Some of what you added on your last visit isn't here. It wasn't saved, or it was deleted since. Saving it again adds it.";

/**
 * Whether the API answered that it won't make the change, so that sending the
 * others is still worth it.
 */
function isRefusal(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    ![401, 408, 429].includes(error.status)
  );
}

export type ChangeQueue<Saved extends { slug: string }, Change> = ReturnType<
  typeof createChangeQueue<Saved, Change>
>;

export function createChangeQueue<Saved extends { slug: string }, Change>({
  saved: initial,
  rows,
  apply,
  refuse,
  storage,
  draft = [],
  written = () => null,
  onReplaced = () => undefined,
}: QueueOptions<Saved, Change>) {
  type Unsaved = UnsavedChange<Change>;
  interface Pending extends Unsaved {
    done?: string;
  }

  let saved = initial;
  let pending: Pending[] = [];
  let failed: UnsavedGroup<Change>[] = [];
  let stacks: UndoStacks<SavedChange<Change>> = { done: [], undone: [] };
  let notice: QueueNotice | null = null;
  let lastId = 0;
  let queue: Promise<void> = Promise.resolve();
  let draftStored = draft.length > 0;
  /** The record was deleted: nothing more is saved or kept. */
  let closed = false;
  const listeners = new Set<() => void>();

  const current = () =>
    pending.reduce((record, { change }) => apply(record, change), saved);

  const build = (): QueueSnapshot<Saved, Change> => ({
    saved,
    pending: pending.map(({ change }) => change),
    failed,
    notice,
    canUndo: pending.length > 0 || stacks.done.length > 0,
    canRedo: pending.length === 0 && stacks.undone.length > 0,
  });

  /** Keeps everything unsaved in the browser, or removes what is saved. */
  const store = () => {
    if (closed) return;
    const change = written();
    const unsaved: Unsaved[] = [
      ...failed.flatMap((group) => group.changes),
      ...pending.map(({ change, sent }) => ({ change, sent })),
      ...(change ? [{ change, sent: false }] : []),
    ];
    if (unsaved.length > 0) {
      storage.writeDraft(unsaved);
      draftStored = true;
    } else if (draftStored) {
      storage.clearDraft();
      draftStored = false;
    }
  };

  const notify = (
    message: string,
    tone: QueueNotice["tone"],
    canUndo = false,
  ) => {
    lastId += 1;
    notice = { id: lastId, message, tone, canUndo };
  };

  const keepBack = (changes: Unsaved[], message: string, merge = true) => {
    if (changes.length === 0) return;
    const same = failed.find((group) => merge && group.message === message);
    if (same) {
      failed = failed.map((group) =>
        group === same
          ? { ...group, changes: [...group.changes, ...changes] }
          : group,
      );
      return;
    }
    lastId += 1;
    failed = [...failed, { id: lastId, message, changes }];
  };

  /** What changes made before `newer` still have to say, oldest first. */
  const superseded = (changes: readonly Unsaved[], newer: Change) =>
    changes.flatMap((entry) => {
      const change = withoutSuperseded(rows, entry.change, newer);
      return change ? [{ ...entry, change }] : [];
    });

  /** The changes, oldest first, that the saved record doesn't have yet. */
  const notSaved = (changes: readonly Unsaved[]): Unsaved[] =>
    changes
      .reduce<Unsaved[]>(
        (kept, { change, sent }) => [
          ...superseded(kept, change),
          { change, sent },
        ],
        [],
      )
      .flatMap((entry) => {
        const change = remaining(rows, entry.change, saved);
        return change ? [{ ...entry, change }] : [];
      });

  /**
   * Splits off the changes that `starts` picks, with every later one that
   * uses a row only they would create.
   */
  const withDependents = <T extends Unsaved>(
    changes: readonly T[],
    starts: (entry: T, lostRows: ReadonlySet<string>) => boolean,
  ): [taken: T[], left: T[]] => {
    const lostRows = new Set<string>();
    const taken: T[] = [];
    const left: T[] = [];
    for (const entry of changes) {
      if (starts(entry, lostRows) || usesAny(rows, entry.change, lostRows)) {
        taken.push(entry);
        for (const id of createdBy(rows, entry.change)) {
          if (!rows.savedRow(saved, id)) lostRows.add(id);
        }
      } else {
        left.push(entry);
      }
    }
    return [taken, left];
  };

  /** Offers what an earlier visit left unsaved. */
  const offerDraft = () => {
    // A new row that was sent and isn't here may have been deleted since.
    const [uncertain, others] = withDependents(
      notSaved(draft),
      ({ change, sent }) => sent && createdBy(rows, change).length > 0,
    );
    const created = new Set(
      [...uncertain, ...others].flatMap(({ change }) =>
        createdBy(rows, change),
      ),
    );
    const isGone = ({ change }: Unsaved) =>
      usesMissing(rows, change, saved) && !usesAny(rows, change, created);
    keepBack(
      others.filter((entry) => !isGone(entry)),
      FROM_LAST_VISIT,
    );
    keepBack(uncertain, MAYBE_DELETED);
    keepBack(others.filter(isGone), GONE);
  };

  offerDraft();
  let snapshot = build();

  const emit = () => {
    if (closed) return;
    snapshot = build();
    store();
    listeners.forEach((listener) => listener());
  };

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const run = queue.then(task);
    // A task that fails must not stop the ones after it.
    queue = run.catch(() => undefined);
    return run;
  };

  const replace = (record: Saved) => {
    saved = record;
    onReplaced();
  };

  /** Reads the record after a failure or an undo leaves it unknown. */
  const reload = async (slug = saved.slug): Promise<unknown> => {
    try {
      replace(await storage.reload(slug));
      return null;
    } catch (error) {
      return error;
    }
  };

  const recordSaved = (
    change: Change,
    before: string,
    historyEntryId: string | null,
  ) => {
    if (!historyEntryId) return;
    stacks = recordChange(stacks, {
      change,
      historyEntryId,
      slugBefore: before === saved.slug ? null : before,
    });
  };

  const handleFailure = async (entry: Pending, error: unknown) => {
    const known = (await reload()) === null;
    const message = failureMessage(error, "save your latest changes");
    if (isRefusal(error)) {
      const [lost, left] = withDependents(pending, (other) => other === entry);
      pending = left;
      // Changes made since go on, so the refused ones give way to them.
      const kept = left.reduce(
        (changes, { change }) => superseded(changes, change),
        lost.map(({ change }): Unsaved => ({ change, sent: false })),
      );
      keepBack(notSaved(kept), message, false);
      return;
    }
    const lost = pending.map(({ change, sent }): Unsaved => ({
      change,
      // The record as it is now shows whether it was saved.
      sent: sent && !known,
    }));
    pending = [];
    keepBack(known ? notSaved(lost) : lost, message);
  };

  const send = (change: Change, done?: string) => {
    const entry: Pending = { change, sent: false, done };
    pending = [...pending, entry];
    void enqueue(async () => {
      // Kept back with a change before it, or the record was deleted.
      if (closed || !pending.includes(entry)) return;
      // Deleting something that is already gone needs no request.
      const wanted = rows.rewrite(
        change,
        (input) => input,
        (id) => rows.savedRow(saved, id) !== undefined,
      );
      if (!wanted) {
        pending = pending.filter((other) => other !== entry);
        emit();
        return;
      }
      // An undo can remove what a change made meanwhile is for.
      if (usesMissing(rows, change, saved)) {
        const [lost, left] = withDependents(
          pending,
          (other) => other === entry,
        );
        pending = left;
        keepBack(
          lost.map((other) => ({ change: other.change, sent: false })),
          GONE,
        );
        emit();
        return;
      }
      entry.sent = true;
      store();
      const { slug } = saved;
      try {
        const { data, historyEntryId } = await storage.save(slug, change);
        pending = pending.filter((other) => other !== entry);
        replace(data);
        recordSaved(change, slug, historyEntryId);
        if (done) notify(done, "info", historyEntryId !== null);
      } catch (error) {
        await handleFailure(entry, error);
      }
      emit();
    });
  };

  /** Shows a change and saves it after the ones before it. */
  const make = (change: Change, done?: string) => {
    failed = failed.flatMap((group) => {
      const changes = superseded(group.changes, change);
      return changes.length > 0 ? [{ ...group, changes }] : [];
    });
    send(change, done);
    emit();
  };

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    /** The record with every change made so far, saved or not. */
    current,
    emit,
    store,
    notify,

    /**
     * Shows a change and saves it after the ones before it, then says `done`.
     * False when the change can't be made, which a notice explains.
     */
    change: (change: Change, done?: string): boolean => {
      if (closed) return false;
      const before = current();
      const refusal = refuse(before, apply(before, change));
      if (refusal) {
        notify(refusal, "error");
        emit();
        return false;
      }
      make(change, done);
      return true;
    },

    /**
     * Makes a change without checking it first, for text already written: if
     * it can't be saved, the text is kept with the reason.
     */
    changeAnyway: (change: Change) => {
      if (!closed) make(change);
    },

    /**
     * Saves a change without showing it first, for a form that shows its own
     * failure. Rejects when it isn't saved.
     */
    saveNow: (change: Change): Promise<void> =>
      enqueue(async () => {
        const { slug } = saved;
        const { data, historyEntryId } = await storage.save(slug, change);
        replace(data);
        recordSaved(change, slug, historyEntryId);
        emit();
      }),

    undo: () => {
      void enqueue(async () => {
        const latest = stacks.done.at(-1);
        if (closed || !latest) return;
        let slug = saved.slug;
        try {
          await storage.undo(latest.historyEntryId);
          slug = latest.slugBefore ?? slug;
          stacks = markUndone(stacks);
          notify("Undone.", "info");
        } catch (error) {
          stacks = dropLatestDone(stacks);
          notify(failureMessage(error, "undo that change"), "error");
        }
        const error = await reload(slug);
        if (error) {
          notify(failureMessage(error, "load the latest version"), "error");
        }
        emit();
      });
    },

    redo: () => {
      void enqueue(async () => {
        const undone = stacks.undone.at(-1);
        if (closed || !undone) return;
        const { slug } = saved;
        try {
          const { data, historyEntryId } = await storage.save(
            slug,
            undone.change,
          );
          replace(data);
          stacks = historyEntryId
            ? markRedone(stacks, {
                ...undone,
                historyEntryId,
                slugBefore: slug === data.slug ? null : slug,
              })
            : dropLatestUndone(stacks);
          notify("Redone.", "info");
        } catch (error) {
          stacks = dropLatestUndone(stacks);
          notify(failureMessage(error, "redo that change"), "error");
          await reload();
        }
        emit();
      });
    },

    /** Makes the changes of one group again. */
    retry: (groupId: number) => {
      const group = failed.find((other) => other.id === groupId);
      if (!group) return;
      failed = failed.filter((other) => other !== group);
      group.changes.forEach(({ change }) => send(change));
      emit();
    },
    discard: (groupId: number) => {
      failed = failed.filter((group) => group.id !== groupId);
      emit();
    },
    discardAll: () => {
      failed = [];
      emit();
    },
    dismissNotice: () => {
      notice = null;
      emit();
    },

    /**
     * Deletes the record once the changes before are saved. After that,
     * nothing is saved, and nothing of it is kept in this browser.
     */
    remove: (request: (slug: string) => Promise<void>): Promise<void> =>
      enqueue(async () => {
        await request(saved.slug);
        closed = true;
        storage.clearDraft();
      }),
    isClosed: () => closed,

    /** Resolves once everything asked for so far is saved or has failed. */
    idle: async () => {
      let last;
      do {
        last = queue;
        await last;
      } while (last !== queue);
    },
  };
}

/** Whether a stored draft is a list of changes, as the queue writes it. */
export function isUnsavedChanges<Change>(
  value: unknown,
  isChange: (change: unknown) => change is Change,
): value is UnsavedChange<Change>[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry: unknown) =>
        entry !== null &&
        typeof entry === "object" &&
        "sent" in entry &&
        typeof entry.sent === "boolean" &&
        "change" in entry &&
        isChange(entry.change),
    )
  );
}
