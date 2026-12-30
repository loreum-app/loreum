"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ApiError, onWorldWrite } from "@/lib/api";
import { fetchHistory, undoHistoryEntry } from "@/lib/history";
import { isKnowledgePath } from "@/lib/knowledge";
import { Button } from "@loreum/ui/button";
import { WorkspaceSection } from "@/components/workspace/section";
import { History } from "lucide-react";
import type { HistoryEntry, HistoryListResponse } from "@loreum/types";
import { refusedByApi, undoFailureText } from "@/lib/undo-failure";
import { previewedAfter } from "@/lib/undo-follow-up";
import { useReadAgainWhile } from "@/lib/use-read-again-while";
import { UndoPreviewDialog } from "@/components/undo-preview-dialog";
import { HistoryEntryItem } from "@/components/history/history-entry";
import { RestoreTextDialog } from "@/components/history/restore-text-dialog";
import { UndoNotices } from "@/components/history/undo-notices";

const PAGE_SIZE = 10;

interface HistorySectionProps {
  projectSlug: string;
  targetModel: string;
  targetId: string;
  /** Bump after the page saves the record, so the new entry shows up. */
  reloadKey?: number;
  /**
   * Called after an undo or a restore of a text succeeds, so the page can
   * refetch the record.
   */
  onUndone?: () => void;
  /** Section title; defaults to "Change history". */
  title?: string;
  /** Said when there is no history. Without it, the section isn't shown. */
  emptyMessage?: string;
}

export function HistorySection({
  projectSlug,
  targetModel,
  targetId,
  reloadKey = 0,
  onUndone,
  title = "Change history",
  emptyMessage,
}: HistorySectionProps) {
  const [data, setData] = useState<HistoryListResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [undoing, setUndoing] = useState(false);
  const [undoError, setUndoError] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  /** The entry in the undo dialog, with what the list has learned since. */
  const [previewEntry, setPreviewEntry] = useState<HistoryEntry | null>(null);
  const [restoreEntry, setRestoreEntry] = useState<HistoryEntry | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const isReading = useRef(false);
  /** Entries whose undo wasn't done yet when this page last heard of it. */
  const underway = useRef<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let stale = false;
    isReading.current = true;
    fetchHistory(projectSlug, {
      targetModel,
      targetId,
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE,
    })
      .then((res) => {
        if (stale) return;
        setData(res);
        setLoadError(null);
        setPreviewEntry((shown) => previewedAfter(shown, res.entries));
        const isDone = res.entries.some(
          ({ id, undoneByEntryId, undoOfEntryId }) =>
            (undoneByEntryId !== null && underway.current.has(id)) ||
            // The entry itself may have left the page by now.
            (undoOfEntryId !== null && underway.current.has(undoOfEntryId)),
        );
        underway.current = new Set(
          res.entries.filter((entry) => entry.undoing).map(({ id }) => id),
        );
        if (isDone) onUndone?.();
      })
      .catch((err) => {
        if (stale) return;
        setLoadError(
          err instanceof ApiError ? err.message : "Couldn't load history",
        );
      })
      .finally(() => {
        if (!stale) isReading.current = false;
      });

    return () => {
      stale = true;
    };
    // onUndone is told of each undo once, whichever function it is by then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectSlug, targetModel, targetId, page, refreshKey, reloadKey]);

  /** Reads the list again, unless a read of it is still on its way. */
  const readAgain = () => {
    if (!isReading.current) setRefreshKey((k) => k + 1);
  };
  // Of undos that this page didn't start, or got no answer to.
  useReadAgainWhile(
    (previewEntry?.undoing || data?.entries.some(({ undoing }) => undoing)) ??
      false,
    readAgain,
  );

  // Who knows a section is saved apart from the page's own saves, which bump
  // reloadKey.
  useEffect(
    () =>
      onWorldWrite((slug, path) => {
        if (slug === projectSlug && isKnowledgePath(path)) {
          setRefreshKey((k) => k + 1);
        }
      }),
    [projectSlug],
  );

  const openPreview = (entry: HistoryEntry) => {
    setUndoError(null);
    setPreviewEntry(entry);
  };

  const handleConfirmUndo = async () => {
    if (!previewEntry) return;
    setUndoing(true);
    setUndoError(null);
    try {
      setNotices(await undoHistoryEntry(projectSlug, previewEntry.id));
      setPreviewEntry(null);
      setRefreshKey((k) => k + 1);
      onUndone?.();
    } catch (err) {
      setUndoError(undoFailureText(err));
      if (!refusedByApi(err)) {
        // The undo may still run, or be done. The list knows.
        setPreviewEntry((shown) => shown && { ...shown, undoing: true });
        underway.current = new Set([...underway.current, previewEntry.id]);
        setRefreshKey((k) => k + 1);
      }
    } finally {
      setUndoing(false);
    }
  };

  if (loadError && !data) {
    return (
      <WorkspaceSection title={title} icon={History}>
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="text-destructive">{loadError}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setRefreshKey((k) => k + 1)}
          >
            Retry
          </Button>
        </div>
      </WorkspaceSection>
    );
  }

  if (data?.total === 0 && emptyMessage) {
    return (
      <WorkspaceSection title={title} icon={History}>
        <p className="text-sm text-muted-foreground">{emptyMessage}</p>
      </WorkspaceSection>
    );
  }
  if (!data || data.total === 0) return null;

  const totalPages = Math.ceil(data.total / PAGE_SIZE);

  return (
    <WorkspaceSection
      title={title}
      icon={History}
      count={data.total}
      action={
        <Link
          href={`/projects/${projectSlug}/history?targetModel=${targetModel}`}
          className="text-xs text-muted-foreground hover:text-foreground hover:underline"
        >
          View all
        </Link>
      }
    >
      <UndoNotices notices={notices} onDismiss={() => setNotices([])} />
      <div className="space-y-2">
        {data.entries.map((entry) => (
          <div key={entry.id} className="rounded-md border px-3 py-2">
            <HistoryEntryItem
              entry={entry}
              showRecord={false}
              onUndo={() => openPreview(entry)}
              onRestore={() => setRestoreEntry(entry)}
              undoing={
                entry.id === previewEntry?.id &&
                (undoing || previewEntry.undoing)
              }
            />
          </div>
        ))}

        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-muted-foreground">
              {data.total} {data.total === 1 ? "entry" : "entries"}
            </span>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                onClick={() => setPage((p) => p - 1)}
                disabled={page === 0}
              >
                Prev
              </Button>
              <span className="text-xs text-muted-foreground">
                {page + 1}/{totalPages}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                onClick={() => setPage((p) => p + 1)}
                disabled={page + 1 >= totalPages}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </div>

      <UndoPreviewDialog
        projectSlug={projectSlug}
        entry={previewEntry}
        open={previewEntry !== null}
        onOpenChange={(isOpen) => !isOpen && setPreviewEntry(null)}
        onConfirm={handleConfirmUndo}
        confirming={undoing}
        error={undoError}
      />
      <RestoreTextDialog
        projectSlug={projectSlug}
        entry={restoreEntry}
        onClose={() => setRestoreEntry(null)}
        onRestored={(unshared) => {
          setNotices(unshared);
          setRefreshKey((k) => k + 1);
          onUndone?.();
        }}
      />
    </WorkspaceSection>
  );
}
