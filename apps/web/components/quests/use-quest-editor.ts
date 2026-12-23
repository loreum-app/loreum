"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Quest } from "@loreum/types";
import {
  changeFlow,
  deleteQuest,
  failureMessage,
  getQuest,
  undoHistoryEntry,
  updateQuest,
} from "@/lib/quests/api";
import {
  applyChange,
  stillPossible,
  type QuestChange,
  type QuestLookups,
} from "@/lib/quests/changes";
import { isAuthorQuest } from "@/lib/quests/list";
import {
  dropLatestDone,
  dropLatestUndone,
  markRedone,
  markUndone,
  recordChange,
  type UndoStacks,
} from "@/lib/undo-stacks";

/** A saved change that can be undone through the project history. */
interface SavedChange {
  change: QuestChange;
  historyEntryId: string;
  /** Undoing a rename brings the old address back. */
  slugBefore: string;
}

interface Waiting {
  change: QuestChange;
}

interface EditorState {
  /** The quest as the API last returned it. */
  saved: Quest;
  /** Changes shown but not saved yet, in the order they were made. */
  waiting: Waiting[];
  stacks: UndoStacks<SavedChange>;
}

export interface QuestNotice {
  id: number;
  message: string;
  tone: "info" | "error";
  /** Whether the notice offers Undo. */
  undo?: boolean;
}

export interface QuestEditing {
  /** The quest with every change made so far, saved or not. */
  quest: Quest;
  /** Shows a change at once and saves it after the ones before it. */
  change: (change: QuestChange, done?: string) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Deletes the quest once waiting changes are saved. */
  remove: () => Promise<void>;
  notice: QuestNotice | null;
  dismissNotice: () => void;
}

/**
 * Edits one quest. A change shows at once, and requests run one at a time in
 * the order the changes were made, so undo never overtakes a save. The quest
 * on screen is the last saved one with the waiting changes applied, so
 * dropping a change that failed takes exactly that change back.
 */
export function useQuestEditor({
  projectSlug,
  initial,
  lookups,
}: {
  projectSlug: string;
  initial: Quest;
  lookups: QuestLookups;
}): QuestEditing {
  const [state, setState] = useState<EditorState>({
    saved: initial,
    waiting: [],
    stacks: { done: [], undone: [] },
  });
  // Queued requests read the state as it is when they run.
  const latest = useRef(state);
  const update = useCallback((next: (state: EditorState) => EditorState) => {
    latest.current = next(latest.current);
    setState(latest.current);
  }, []);

  const queue = useRef<Promise<void>>(Promise.resolve());
  const enqueue = useCallback((task: () => Promise<void>): Promise<void> => {
    const run = queue.current.then(task);
    // A task that fails must not stop the ones after it.
    queue.current = run.catch(() => undefined);
    return run;
  }, []);

  const [notice, setNotice] = useState<QuestNotice | null>(null);
  const noticeId = useRef(0);
  const notify = useCallback((next: Omit<QuestNotice, "id">) => {
    noticeId.current += 1;
    setNotice({ ...next, id: noticeId.current });
  }, []);

  /** Loads the quest again, after an undo or a failure leaves it unknown. */
  const reload = useCallback(
    async (slug: string) => {
      const quest = await getQuest(projectSlug, slug);
      if (isAuthorQuest(quest)) update((s) => ({ ...s, saved: quest }));
    },
    [projectSlug, update],
  );

  const send = useCallback(
    (change: QuestChange) => {
      const { slug } = latest.current.saved;
      return change.kind === "flow"
        ? changeFlow(projectSlug, slug, change.flow)
        : updateQuest(projectSlug, slug, change.details);
    },
    [projectSlug],
  );

  const change = useCallback(
    (next: QuestChange, done?: string) => {
      const entry: Waiting = { change: next };
      update((s) => ({ ...s, waiting: [...s.waiting, entry] }));
      void enqueue(async () => {
        // Dropped because a change it builds on failed.
        if (!latest.current.waiting.includes(entry)) return;
        const slugBefore = latest.current.saved.slug;
        try {
          const { data, historyEntryId } = await send(next);
          update((s) => ({
            saved: data,
            waiting: s.waiting.filter((other) => other !== entry),
            stacks: historyEntryId
              ? recordChange(s.stacks, {
                  change: next,
                  historyEntryId,
                  slugBefore,
                })
              : s.stacks,
          }));
          if (done) {
            notify({
              tone: "info",
              message: done,
              undo: historyEntryId !== null,
            });
          }
        } catch (error) {
          update((s) => ({
            ...s,
            waiting: stillPossible(
              s.waiting.filter((other) => other !== entry),
              next,
              s.saved,
            ),
          }));
          notify({
            tone: "error",
            message: failureMessage(error, "save that change"),
          });
          // The request may have been saved without its answer arriving. If
          // this fails too, the last quest the API returned stays.
          await reload(slugBefore).catch(() => undefined);
        }
      });
    },
    [enqueue, notify, reload, send, update],
  );

  const undo = useCallback(() => {
    void enqueue(async () => {
      const latestDone = latest.current.stacks.done.at(-1);
      if (!latestDone) return;
      let { slug } = latest.current.saved;
      try {
        await undoHistoryEntry(projectSlug, latestDone.historyEntryId);
        if (latestDone.change.kind === "details") slug = latestDone.slugBefore;
        update((s) => ({ ...s, stacks: markUndone(s.stacks) }));
        notify({ tone: "info", message: "Undone." });
      } catch (error) {
        update((s) => ({ ...s, stacks: dropLatestDone(s.stacks) }));
        notify({
          tone: "error",
          message: failureMessage(error, "undo that change"),
        });
      }
      await reload(slug).catch((error: unknown) =>
        notify({
          tone: "error",
          message: failureMessage(error, "load the quest again"),
        }),
      );
    });
  }, [enqueue, notify, projectSlug, reload, update]);

  const redo = useCallback(() => {
    void enqueue(async () => {
      const undone = latest.current.stacks.undone.at(-1);
      if (!undone) return;
      const slugBefore = latest.current.saved.slug;
      try {
        const { data, historyEntryId } = await send(undone.change);
        update((s) => ({
          ...s,
          saved: data,
          stacks: historyEntryId
            ? markRedone(s.stacks, { ...undone, historyEntryId, slugBefore })
            : dropLatestUndone(s.stacks),
        }));
        notify({ tone: "info", message: "Redone." });
      } catch (error) {
        update((s) => ({ ...s, stacks: dropLatestUndone(s.stacks) }));
        notify({
          tone: "error",
          message: failureMessage(error, "redo that change"),
        });
      }
    });
  }, [enqueue, notify, send, update]);

  const remove = useCallback(
    () => enqueue(() => deleteQuest(projectSlug, latest.current.saved.slug)),
    [enqueue, projectSlug],
  );

  // Closing the tab would stop a request that hasn't been sent.
  const saving = state.waiting.length > 0;
  useEffect(() => {
    if (!saving) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [saving]);

  const quest = useMemo(
    () =>
      state.waiting.reduce(
        (shown, entry) => applyChange(shown, entry.change, lookups),
        state.saved,
      ),
    [state.saved, state.waiting, lookups],
  );
  const dismissNotice = useCallback(() => setNotice(null), []);

  return {
    quest,
    change,
    undo,
    redo,
    canUndo: saving || state.stacks.done.length > 0,
    canRedo: !saving && state.stacks.undone.length > 0,
    remove,
    notice,
    dismissNotice,
  };
}
