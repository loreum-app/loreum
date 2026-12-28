"use client";

import { useState } from "react";
import type { HistoryEntry } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { ApiError } from "@/lib/api";
import { fetchHistory } from "@/lib/history";
import { HistoryEntryItem } from "./history-entry";

const PAGE_SIZE = 50;

/** What a restore did to each record, read when the author asks for it. */
export function RestoredRecords({
  projectSlug,
  restoreId,
}: {
  projectSlug: string;
  restoreId: string;
}) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMore = async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await fetchHistory(projectSlug, {
        restoreId,
        limit: PAGE_SIZE,
        offset: entries?.length ?? 0,
      });
      setEntries([...(entries ?? []), ...page.entries]);
      setTotal(page.total);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't load the records",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mt-2">
      {entries && (
        <ul className="space-y-3 border-l pl-3">
          {entries.map((entry) => (
            <li key={entry.id}>
              <HistoryEntryItem entry={entry} showRecord />
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {(!entries || entries.length < total) && (
        <Button
          size="sm"
          variant="ghost"
          disabled={loading}
          onClick={() => void loadMore()}
        >
          {loading
            ? "Loading..."
            : entries
              ? "Show more records"
              : "Show the restored records"}
        </Button>
      )}
    </div>
  );
}
