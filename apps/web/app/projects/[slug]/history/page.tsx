"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import { ApiError } from "@/lib/api";
import { fetchHistory, undoHistoryEntry } from "@/lib/history";
import { Button } from "@loreum/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { History, ChevronLeft, ChevronRight } from "lucide-react";
import type { HistoryEntry, HistoryListResponse } from "@loreum/types";
import { refusedByApi, undoFailureText } from "@/lib/undo-failure";
import { previewedAfter } from "@/lib/undo-follow-up";
import { useReadAgainWhile } from "@/lib/use-read-again-while";
import { UndoPreviewDialog } from "@/components/undo-preview-dialog";
import { HistoryEntryItem } from "@/components/history/history-entry";
import { ImportEntryItem } from "@/components/history/import-entry";
import { RestoreTextDialog } from "@/components/history/restore-text-dialog";
import { RestoreWorldPanel } from "@/components/history/restore-world-panel";
import { RestoredRecords } from "@/components/history/restored-records";
import { UndoNotices } from "@/components/history/undo-notices";
import { restorePage, startRestore } from "@/lib/restores";

const PAGE_SIZE = 50;

/** Record kinds the list can be filtered to, by ledger model. */
const TARGET_MODELS = [
  { value: "Entity", label: "Entities" },
  { value: "Relationship", label: "Relationships" },
  { value: "LoreArticle", label: "Lore articles" },
  { value: "LoreCategory", label: "Lore categories" },
  { value: "LoreCategoryOrder", label: "Lore category order" },
  { value: "TimelineEvent", label: "Timeline events" },
  { value: "Era", label: "Eras" },
  { value: "ItemType", label: "Entity types" },
  { value: "EntityFieldSchema", label: "Custom fields" },
  { value: "BuiltInTypeAppearance", label: "Entity type colors" },
  { value: "Plotline", label: "Plotlines" },
  { value: "PlotlineOutline", label: "Plot point order" },
  { value: "PlotPoint", label: "Plot points" },
  { value: "Work", label: "Works" },
  { value: "WorkOutline", label: "Chapter and scene order" },
  { value: "Chapter", label: "Chapters" },
  { value: "Scene", label: "Scenes" },
  { value: "Quest", label: "Quests" },
  { value: "Conversation", label: "Conversations" },
  { value: "Tag", label: "Tags" },
  { value: "StyleGuide", label: "Style guide" },
  { value: "Project", label: "World settings" },
];

const FILTER_ITEMS = [{ value: "all", label: "All types" }, ...TARGET_MODELS];

export default function HistoryPage() {
  const params = useRouteParams<{ slug: string }>();
  const [data, setData] = useState<HistoryListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  /** The entry in the undo dialog, with what the list has learned since. */
  const [previewEntry, setPreviewEntry] = useState<HistoryEntry | null>(null);
  const [restoreEntry, setRestoreEntry] = useState<HistoryEntry | null>(null);
  const [filterModel, setFilterModel] = useState("all");
  const [refreshKey, setRefreshKey] = useState(0);
  const isReading = useRef(false);
  const router = useRouter();
  const [startingRestore, setStartingRestore] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const targetModel = filterModel === "all" ? undefined : filterModel;

  useEffect(() => {
    let stale = false;
    isReading.current = true;
    fetchHistory(params.slug, {
      targetModel,
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE,
    })
      .then((res) => {
        if (stale) return;
        setData(res);
        setLoadError(null);
        setPreviewEntry((shown) => previewedAfter(shown, res.entries));
      })
      .catch((err) => {
        if (stale) return;
        setLoadError(
          err instanceof ApiError ? err.message : "Couldn't load history",
        );
      })
      .finally(() => {
        if (stale) return;
        isReading.current = false;
        setLoading(false);
      });

    return () => {
      stale = true;
    };
  }, [params.slug, page, targetModel, refreshKey]);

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

  const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 0;

  const openPreview = (entry: HistoryEntry) => {
    setUndoError(null);
    setPreviewEntry(entry);
  };

  const handleUndo = async (entryId: string) => {
    setUndoing(entryId);
    setUndoError(null);
    try {
      setNotices(await undoHistoryEntry(params.slug, entryId));
      setPreviewEntry(null);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setUndoError(undoFailureText(err));
      if (!refusedByApi(err)) {
        // The undo may still run, or be done. The list knows.
        setPreviewEntry((shown) => shown && { ...shown, undoing: true });
        setRefreshKey((k) => k + 1);
      }
    } finally {
      setUndoing(null);
    }
  };

  /** Opens the preview of a restore; nothing changes yet. */
  const previewRestore = async (moment: Parameters<typeof startRestore>[1]) => {
    setStartingRestore(true);
    setRestoreError(null);
    try {
      const { id } = await startRestore(params.slug, moment);
      router.push(restorePage(params.slug, id));
    } catch (err) {
      setRestoreError(
        err instanceof ApiError ? err.message : "Couldn't start the preview",
      );
      setStartingRestore(false);
    }
  };

  const restoreWorldBefore = (entry: HistoryEntry) =>
    startingRestore
      ? undefined
      : () => void previewRestore({ beforeEntryId: entry.id });

  const renderEntry = (entry: HistoryEntry) => (
    <HistoryEntryItem
      entry={entry}
      showRecord
      onUndo={() => openPreview(entry)}
      onRestore={() => setRestoreEntry(entry)}
      onRestoreWorld={restoreWorldBefore(entry)}
      undoing={
        undoing === entry.id ||
        (previewEntry?.undoing && entry.id === previewEntry.id)
      }
    />
  );

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1>Change History</h1>
          <p className="text-sm text-muted-foreground">
            Every change to this world
          </p>
        </div>
      </div>

      <RestoreWorldPanel
        projectSlug={params.slug}
        onChoose={(at) => void previewRestore({ at })}
        starting={startingRestore}
      />
      {restoreError && (
        <p role="alert" className="mb-6 text-sm text-destructive">
          {restoreError}
        </p>
      )}

      <div className="mb-6 flex items-center gap-3">
        <Select
          items={FILTER_ITEMS}
          value={filterModel}
          onValueChange={(v) => {
            setFilterModel(v ?? "all");
            setPage(0);
          }}
        >
          <SelectTrigger className="w-48">
            <SelectValue placeholder="All types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {TARGET_MODELS.map((m) => (
              <SelectItem key={m.value} value={m.value}>
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {data && (
          <span className="text-sm text-muted-foreground">
            {data.total} {data.total === 1 ? "entry" : "entries"}
          </span>
        )}
      </div>

      <UndoNotices notices={notices} onDismiss={() => setNotices([])} />

      {loadError ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed py-16"
        >
          <p className="text-sm text-destructive">{loadError}</p>
          <Button variant="outline" onClick={() => setRefreshKey((k) => k + 1)}>
            Retry
          </Button>
        </div>
      ) : data && data.entries.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-16">
          <History className="mb-4 h-10 w-10 text-muted-foreground" />
          <p className="mb-2 text-lg font-medium">No history yet</p>
          <p className="text-sm text-muted-foreground">
            Changes to this project will appear here
          </p>
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {data?.entries.map((entry) => (
              <div
                key={entry.id}
                className="rounded-lg border bg-card px-4 py-3"
              >
                {entry.import ? (
                  <ImportEntryItem
                    projectSlug={params.slug}
                    entry={entry}
                    data={entry.import}
                    targetModel={targetModel}
                    refreshKey={refreshKey}
                    onReadAgain={readAgain}
                    renderEntry={renderEntry}
                    onUndone={(unshared) => {
                      setNotices(unshared);
                      setRefreshKey((k) => k + 1);
                    }}
                    onRestoreWorld={restoreWorldBefore(entry)}
                  />
                ) : (
                  renderEntry(entry)
                )}
                {entry.restore?.opens && (
                  <RestoredRecords
                    projectSlug={params.slug}
                    restoreId={entry.restore.id}
                  />
                )}
              </div>
            ))}
          </div>

          {totalPages > 1 && (
            <div className="mt-6 flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                {data!.total} {data!.total === 1 ? "entry" : "entries"}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="Previous page"
                  onClick={() => setPage((p) => p - 1)}
                  disabled={page === 0}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="text-sm text-muted-foreground">
                  {page + 1} / {totalPages}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="Next page"
                  onClick={() => setPage((p) => p + 1)}
                  disabled={page + 1 >= totalPages}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}
      <UndoPreviewDialog
        projectSlug={params.slug}
        entry={previewEntry}
        open={previewEntry !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewEntry(null);
        }}
        onConfirm={() => {
          if (previewEntry) handleUndo(previewEntry.id);
        }}
        confirming={!!undoing}
        error={undoError}
      />
      <RestoreTextDialog
        projectSlug={params.slug}
        entry={restoreEntry}
        onClose={() => setRestoreEntry(null)}
        onRestored={(unshared) => {
          setNotices(unshared);
          setRefreshKey((k) => k + 1);
        }}
      />
    </div>
  );
}
