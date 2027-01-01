"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StoryGrid } from "@loreum/types";
import { api, ApiError, apiWithHistoryEntry } from "@/lib/api";
import { useLivePage, useLoadOfRecord } from "@/lib/live/live-page";
import { isRefusal } from "@/lib/refusal";
import { undoHistoryEntry } from "@/lib/history";
import { failureMessage } from "@/lib/quests/api";
import {
  changeBody,
  withChange,
  type GridChange,
  type GridRecord,
} from "@/lib/story-grid";
import {
  dropLatestDone,
  dropLatestUndone,
  markRedone,
  markUndone,
  recordChange,
  type UndoStacks,
} from "@/lib/undo-stacks";
import { undoFailureText } from "@/lib/undo-failure";

interface EntityRow extends GridRecord {
  type: string;
  item?: { itemType: { slug: string } | null } | null;
}

const NO_RECORDS: ReadonlyMap<string, GridRecord> = new Map();

const workOf = ({ work }: StoryGrid) => work;

type SavedChange = GridChange & { historyEntryId: string };

/**
 * Loads a work's story grid and saves changes to it. A change shows at once,
 * and requests run one at a time in the order they were asked for. Undo goes
 * through the world's history, and redo makes the change again. What others
 * change shows once no request of this page is under way.
 */
export function useStoryGrid(projectSlug: string, workSlug: string) {
  const base = `/projects/${projectSlug}/storyboard`;
  const [saved, setSaved] = useState<StoryGrid | null>(null);
  const [pending, setPending] = useState<readonly GridChange[]>([]);
  const [failure, setFailure] = useState<{
    message: string;
    missing: boolean;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [busy, setBusy] = useState(0);
  const stacks = useRef<UndoStacks<SavedChange>>({ done: [], undone: [] });
  const queue = useRef<Promise<void>>(Promise.resolve());

  // Each record as it was last read, since a co-author can rename one while
  // it is remembered here as a column or in a change to redo.
  const latest = useRef(NO_RECORDS);
  const [records, setRecords] = useState(NO_RECORDS);
  const learn = useCallback((read: readonly GridRecord[]) => {
    latest.current = new Map([
      ...latest.current,
      ...read.map((record): [string, GridRecord] => [
        record.id,
        { ...latest.current.get(record.id), ...record },
      ]),
    ]);
    setRecords(latest.current);
  }, []);

  const loadGrid = useLoadOfRecord<StoryGrid>(
    `${base}/works`,
    workSlug,
    workOf,
    { below: "/grid" },
  );
  const read = useCallback(async () => {
    const grid = await loadGrid();
    learn([...grid.characters, ...grid.plotlines, ...grid.places]);
    return grid;
  }, [loadGrid, learn]);
  /** The characters and places that no scene has, which the grid leaves out. */
  const readEntities = useCallback(async () => {
    try {
      const rows = await api<EntityRow[]>(`/projects/${projectSlug}/entities`);
      learn(
        rows.map(({ id, name, slug, type, item }) => ({
          id,
          name,
          slug,
          type,
          itemTypeSlug: item?.itemType?.slug ?? null,
        })),
      );
    } catch {
      // Without them, a scene's own form adds what no scene has yet.
    }
  }, [projectSlug, learn]);
  useEffect(() => void readEntities(), [readEntities]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stale = false;
    read().then(
      (grid) => {
        if (stale) return;
        setSaved(grid);
        setFailure(null);
      },
      (error: unknown) =>
        !stale &&
        setFailure({
          message: failureMessage(error, "load the story grid"),
          missing: error instanceof ApiError && error.status === 404,
        }),
    );
    return () => {
      stale = true;
    };
  }, [read, attempt]);

  const live = useLivePage({
    ...(saved && { record: { model: "Work" as const, id: saved.work.id } }),
    shown: saved,
    load: read,
    show: setSaved,
    showsTexts: false,
    hold: busy > 0,
  });

  const setStacks = (next: UndoStacks<SavedChange>) => {
    stacks.current = next;
    setCanUndo(next.done.length > 0);
    setCanRedo(next.undone.length > 0);
  };

  const enqueue = (task: () => Promise<void>) => {
    setBusy((count) => count + 1);
    queue.current = queue.current
      .then(task)
      .finally(() => setBusy((count) => count - 1));
  };

  /** Shows what is stored, after a request that may have changed it. */
  const readAgain = async () => {
    try {
      setSaved(await read());
    } catch (error) {
      setProblem(failureMessage(error, "load the latest version"));
    }
  };

  /** Reads again after a change failed, also names no scene has. */
  const recover = async (error: unknown) => {
    await Promise.all([
      readAgain(),
      ...(isRefusal(error) ? [readEntities()] : []),
    ]);
  };

  const save = async (made: GridChange) => {
    const { column } = made;
    const change = { ...made, column: latest.current.get(column.id) ?? column };
    const { historyEntryId } = await apiWithHistoryEntry(
      `${base}/scenes/${change.sceneId}`,
      { method: "PATCH", body: JSON.stringify(changeBody(change)) },
    );
    setSaved((grid) => grid && withChange(grid, change));
    return historyEntryId;
  };

  const change = (made: GridChange) => {
    setProblem(null);
    setPending((changes) => [...changes, made]);
    enqueue(async () => {
      try {
        const historyEntryId = await save(made);
        if (historyEntryId) {
          setStacks(recordChange(stacks.current, { ...made, historyEntryId }));
        }
      } catch (error) {
        setProblem(failureMessage(error, "save that change"));
        await recover(error);
      } finally {
        setPending((changes) => changes.filter((other) => other !== made));
      }
    });
  };

  const undo = () => {
    setProblem(null);
    enqueue(async () => {
      const undone = stacks.current.done.at(-1);
      if (!undone) return;
      try {
        await undoHistoryEntry(projectSlug, undone.historyEntryId);
        setStacks(markUndone(stacks.current));
      } catch (error) {
        // A refused undo stays refused; any other can be tried again.
        if (isRefusal(error)) setStacks(dropLatestDone(stacks.current));
        setProblem(undoFailureText(error, "Couldn't undo that change. "));
      }
      await readAgain();
    });
  };

  const redo = () => {
    setProblem(null);
    enqueue(async () => {
      const redone = stacks.current.undone.at(-1);
      if (!redone) return;
      try {
        const historyEntryId = await save(redone);
        setStacks(
          historyEntryId
            ? markRedone(stacks.current, { ...redone, historyEntryId })
            : dropLatestUndone(stacks.current),
        );
      } catch (error) {
        if (isRefusal(error)) setStacks(dropLatestUndone(stacks.current));
        setProblem(failureMessage(error, "redo that change"));
        await recover(error);
      }
    });
  };

  const grid = useMemo(
    () => saved && pending.reduce(withChange, saved),
    [saved, pending],
  );
  return {
    grid,
    live,
    /** Each record as it was last read, by id. */
    records,
    failure,
    problem,
    retry: () => {
      setFailure(null);
      setAttempt((count) => count + 1);
    },
    change,
    undo,
    redo,
    canUndo: canUndo || pending.length > 0,
    canRedo: canRedo && pending.length === 0,
    saving: busy > 0,
  };
}
