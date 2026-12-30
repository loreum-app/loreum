"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  HistoryEntry,
  HistoryImport,
  HistoryListResponse,
  ImportPart,
  WorldImport,
} from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { Undo2 } from "lucide-react";
import { UndoImportDialog } from "@/components/imports/undo-import-dialog";
import { WorkProgress } from "@/components/work-progress";
import { api, ApiError } from "@/lib/api";
import { fetchHistory, undoHistoryEntry } from "@/lib/history";
import { undoingLabel } from "@/lib/imports";
import { useWorldReadOnly } from "@/lib/project-context";
import { undoFailureText } from "@/lib/undo-failure";
import { useReadAgainWhile } from "@/lib/use-read-again-while";
import { cn } from "@/lib/utils";
import { actorDisplay, entryTimes, RestoreWorldButton } from "./history-entry";

const PAGE_SIZE = 50;
/** The most entries that the API sends at once. */
const MAX_PAGE_SIZE = 200;

/**
 * A whole import as one entry of the history, or the undo of one. An import
 * opens to the entries of its records, and the person who made it can undo
 * all of it at once.
 */
export function ImportEntryItem({
  projectSlug,
  entry,
  data,
  targetModel,
  refreshKey,
  onReadAgain,
  renderEntry,
  onUndone,
  onRestoreWorld,
}: {
  projectSlug: string;
  /** The entry that stands for the import. */
  entry: HistoryEntry;
  data: HistoryImport;
  /** The kind of record that the history is filtered to. */
  targetModel?: string;
  /** Changes when the history is read again, so the open list is too. */
  refreshKey: number;
  /** Called for that over and over while a record in the list is being undone. */
  onReadAgain: () => void;
  renderEntry: (entry: HistoryEntry) => React.ReactNode;
  /**
   * Called when entries of the import were undone here, with a sentence for
   * each thing that is no longer shared with players.
   */
  onUndone: (notices: string[]) => void;
  /** Starts a restore of the whole world to just before the import. */
  onRestoreWorld?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();

  return (
    <div
      className={cn(
        "min-w-0",
        data.undone === "all" && !data.isUndo && "opacity-60",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0 grow basis-56">
          <p className="text-sm font-medium break-words">
            {entry.summary}
            {(entry.undoing || data.undone !== "none") && !data.isUndo && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {entry.undoing
                  ? "(being undone)"
                  : data.undone === "all"
                    ? "(undone)"
                    : "(partly undone)"}
              </span>
            )}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground break-words">
            {entryTimes(entry)} &middot; {actorDisplay(entry)}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          {data.hasProgress && (
            <Link
              href={`/import/${data.id}`}
              className={buttonVariants({ size: "sm", variant: "ghost" })}
            >
              See the progress
            </Link>
          )}
          {data.canUndo && !entry.undoing && (
            <UndoImport importId={data.id} partly={data.undone === "partly"} />
          )}
          {data.left.length > 0 && (
            <UndoRest
              projectSlug={projectSlug}
              entryIds={data.left}
              underway={entry.undoing}
              onUndone={onUndone}
            />
          )}
          <RestoreWorldButton entry={entry} onClick={onRestoreWorld} />
        </div>
      </div>
      {!data.isUndo && (
        <>
          <Button
            size="sm"
            variant="ghost"
            className="mt-1 -ml-2.5 text-muted-foreground"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((was) => !was)}
          >
            {open ? "Hide the changes" : "Show the changes"}
          </Button>
          {open && (
            <div id={listId}>
              <ImportedRecords
                projectSlug={projectSlug}
                importId={data.id}
                targetModel={targetModel}
                refreshKey={refreshKey}
                onReadAgain={onReadAgain}
                renderEntry={renderEntry}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ImportedRecords({
  projectSlug,
  importId,
  targetModel,
  refreshKey,
  onReadAgain,
  renderEntry,
}: {
  projectSlug: string;
  importId: string;
  targetModel?: string;
  refreshKey: number;
  onReadAgain: () => void;
  renderEntry: (entry: HistoryEntry) => React.ReactNode;
}) {
  const [list, setList] = useState<HistoryListResponse | null>(null);
  /** How many entries the list shows once it is read again. */
  const [shown, setShown] = useState(PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isReading = useRef(false);

  const read = (offset: number, limit: number) =>
    fetchHistory(projectSlug, { importId, targetModel, limit, offset });

  useEffect(() => {
    let stale = false;
    isReading.current = true;
    read(0, Math.min(shown, MAX_PAGE_SIZE))
      .then(
        (first) => {
          if (stale) return;
          setList(first);
          setShown(Math.max(first.entries.length, PAGE_SIZE));
          setError(null);
        },
        (err: unknown) => !stale && setError(failureText(err)),
      )
      .finally(() => {
        if (!stale) isReading.current = false;
      });
    return () => {
      stale = true;
    };
    // Only another list, or a change to it, is a reason to read it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectSlug, importId, targetModel, refreshKey]);

  useReadAgainWhile(
    list?.entries.some(({ undoing }) => undoing) ?? false,
    () => {
      if (!isReading.current) onReadAgain();
    },
  );

  const showMore = async (entries: HistoryEntry[]) => {
    setLoading(true);
    setError(null);
    try {
      const next = await read(entries.length, PAGE_SIZE);
      const all = [...entries, ...next.entries];
      setList({ entries: all, total: next.total });
      setShown(all.length);
    } catch (err) {
      setError(failureText(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mt-2">
      {!list && !error && (
        <p className="text-sm text-muted-foreground">Loading...</p>
      )}
      {list && (
        <ul className="space-y-3 border-l pl-3">
          {list.entries.map((entry) => (
            <li key={entry.id}>{renderEntry(entry)}</li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {list && list.entries.length < list.total && (
        <Button
          size="sm"
          variant="ghost"
          className="mt-2"
          disabled={loading}
          onClick={() => void showMore(list.entries)}
        >
          {loading ? "Loading..." : "Show more"}
        </Button>
      )}
    </div>
  );
}

const failureText = (err: unknown) =>
  err instanceof ApiError ? err.message : "Couldn't load the changes.";

const UNDO_REST = "Undo the rest";

/**
 * Undoes what is left of an import that is no longer kept, or that someone
 * else made, one part after the other with the history's own undo.
 */
function UndoRest({
  projectSlug,
  entryIds,
  underway,
  onUndone,
}: {
  projectSlug: string;
  entryIds: readonly string[];
  /** An undo of the import runs already, here or elsewhere. */
  underway: boolean;
  onUndone: (notices: string[]) => void;
}) {
  const readOnly = useWorldReadOnly();
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<WorldImport["progress"] | null>(
    null,
  );
  if (readOnly) return null;

  const undo = async () => {
    const notices: string[] = [];
    let done = 0;
    const show = () =>
      setProgress({ done, total: entryIds.length, secondsLeft: null });
    show();
    try {
      for (const id of entryIds) {
        notices.push(...(await undoHistoryEntry(projectSlug, id)));
        done += 1;
        show();
      }
    } catch (err) {
      // The dialog shows the reason, and the list what was undone until then.
      if (done) onUndone(notices);
      throw new Error(undoFailureText(err));
    } finally {
      setProgress(null);
    }
    onUndone(notices);
  };

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="shrink-0"
        disabled={underway}
        onClick={() => setConfirming(true)}
      >
        <Undo2 className="mr-1 size-3.5" />
        {UNDO_REST}
      </Button>
      <UndoImportDialog
        open={confirming}
        onOpenChange={setConfirming}
        parts={[]}
        onUndo={undo}
        pendingLabel="Undoing..."
      >
        {progress && (
          <WorkProgress
            title={undoingLabel(progress)}
            progress={progress}
            note="Keep this page open. If you leave it, the undo stops after this part, and you can undo the rest later."
            className="mt-2"
          />
        )}
      </UndoImportDialog>
    </>
  );
}

/** Undoes the import as its own page does, and shows the progress there. */
function UndoImport({
  importId,
  partly,
}: {
  importId: string;
  partly: boolean;
}) {
  const readOnly = useWorldReadOnly();
  const router = useRouter();
  const [parts, setParts] = useState<ImportPart[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (readOnly) return null;

  const ask = async () => {
    setLoading(true);
    setError(null);
    try {
      const { result } = await api<WorldImport>(`/me/imports/${importId}`);
      setParts(result?.parts ?? []);
      setConfirming(true);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't load this import.",
      );
    } finally {
      setLoading(false);
    }
  };
  const undo = async () => {
    await api(`/me/imports/${importId}/undo`, { method: "POST" });
    router.push(`/import/${importId}`);
  };

  return (
    <div>
      <Button
        size="sm"
        variant="ghost"
        disabled={loading}
        onClick={() => void ask()}
      >
        <Undo2 className="mr-1 size-3.5" />
        {partly ? UNDO_REST : "Undo this import"}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <UndoImportDialog
        open={confirming}
        onOpenChange={setConfirming}
        parts={parts ?? []}
        onUndo={undo}
      />
    </div>
  );
}
