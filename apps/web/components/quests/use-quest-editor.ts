"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Quest } from "@loreum/types";
import { clearRecordDrafts, draftKey } from "@/lib/drafts";
import { undoHistoryEntry } from "@/lib/history";
import {
  changeFlow,
  deleteQuest,
  findAgain,
  getQuest,
  listQuests,
  updateQuest,
} from "@/lib/quests/api";
import {
  createChangeQueue,
  type QueueNotice,
  type UnsavedGroup,
} from "@/lib/quests/change-queue";
import {
  applyChange,
  isQuestChange,
  pastQuestLimit,
  QUEST_ROWS,
  type QuestChange,
  type QuestLookups,
} from "@/lib/quests/changes";
import { isAuthorQuest } from "@/lib/quests/list";
import { NO_DRAFT, openUnsavedDraft } from "@/lib/quests/unsaved-draft";

export interface QuestEditing {
  /** The quest with every change made so far, saved or not. */
  quest: Quest;
  /** The quest as the API last returned it. */
  saved: Quest;
  /** Shows what others changed (see the queue's refresh). */
  refresh: () => Promise<Quest>;
  /**
   * Shows a change at once and saves it after the ones before it. False when
   * the change can't be made, which the notice explains.
   */
  change: (change: QuestChange, done?: string) => boolean;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Deletes the quest once waiting changes are saved. */
  remove: () => Promise<void>;
  /** Whether a change is on its way to the server. */
  saving: boolean;
  /** Changes that couldn't be saved and no longer show. */
  failed: readonly UnsavedGroup<QuestChange>[];
  retry: (groupId: number) => void;
  discard: (groupId: number) => void;
  discardAll: () => void;
  notice: QueueNotice | null;
  dismissNotice: () => void;
}

/** Starts a queue that saves to the API and keeps drafts in this browser. */
function openQuest(
  projectId: string,
  projectSlug: string,
  initial: Quest,
  readOnly: boolean,
  startingLookups: QuestLookups,
) {
  let lookups = startingLookups;
  const draft = readOnly
    ? NO_DRAFT
    : openUnsavedDraft(draftKey(projectId, initial.id, "quest"), isQuestChange);
  const queue = createChangeQueue<Quest, QuestChange>({
    saved: initial,
    rows: QUEST_ROWS,
    apply: (quest, change) => applyChange(quest, change, lookups),
    refuse: pastQuestLimit,
    draft: draft.found,
    storage: {
      save: (slug, change) =>
        change.kind === "flow"
          ? changeFlow(projectSlug, slug, change.flow)
          : updateQuest(projectSlug, slug, change.details),
      undo: (entryId) => undoHistoryEntry(projectSlug, entryId),
      reload: async (record) => {
        const quest = await findAgain(
          record,
          (slug) => getQuest(projectSlug, slug),
          () => listQuests(projectSlug),
        );
        if (!isAuthorQuest(quest)) {
          throw new Error("The quest came back without its flowchart.");
        }
        return quest;
      },
      writeDraft: draft.write,
      clearDraft: () => clearRecordDrafts([initial.id]),
    },
  });
  return {
    queue,
    setLookups: (next: QuestLookups) => {
      lookups = next;
    },
  };
}

/** Edits one quest through a change queue (see lib/quests/change-queue.ts). */
export function useQuestEditor({
  projectId,
  projectSlug,
  initial,
  lookups,
  readOnly,
}: {
  projectId: string;
  projectSlug: string;
  initial: Quest;
  lookups: QuestLookups;
  readOnly: boolean;
}): QuestEditing {
  const [{ queue, setLookups }] = useState(() =>
    openQuest(projectId, projectSlug, initial, readOnly, lookups),
  );
  useEffect(() => setLookups(lookups), [lookups, setLookups]);
  const { saved, pending, ...state } = useSyncExternalStore(
    queue.subscribe,
    queue.getSnapshot,
    queue.getSnapshot,
  );

  // Closing the tab would stop a request that hasn't been sent.
  const saving = pending.length > 0;
  useEffect(() => {
    if (!saving) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [saving]);

  // The records a change names can load after it was made.
  const quest = useMemo(
    () =>
      pending.reduce(
        (shown, change) => applyChange(shown, change, lookups),
        saved,
      ),
    [saved, pending, lookups],
  );
  const actions = useMemo(
    () => ({
      change: queue.change,
      refresh: queue.refresh,
      undo: queue.undo,
      redo: queue.redo,
      remove: () => queue.remove((slug) => deleteQuest(projectSlug, slug)),
      retry: queue.retry,
      discard: queue.discard,
      discardAll: queue.discardAll,
      dismissNotice: queue.dismissNotice,
    }),
    [queue, projectSlug],
  );
  return { quest, saved, saving, ...state, ...actions };
}
