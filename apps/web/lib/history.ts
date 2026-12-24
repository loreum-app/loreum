import type {
  HistoryEntry,
  HistoryListResponse,
  UndoneEntry,
} from "@loreum/types";
import { api } from "@/lib/api";

export interface HistoryQuery {
  targetModel?: string;
  targetId?: string;
  limit: number;
  offset: number;
}

/** What an API from before 0.17.0 doesn't send. */
type AddedFields = "contributors" | "lastChangedAt" | "restorableTexts";
type StoredEntry = Omit<HistoryEntry, AddedFields> &
  Partial<Pick<HistoryEntry, AddedFields>>;

/**
 * One page of a world's history, newest first. During a deploy or after a
 * rollback the page can be newer than the API, so the fields 0.17.0 added are
 * filled in: such an entry was written by one person at one time, and the API
 * can't restore its texts.
 */
export async function fetchHistory(
  projectSlug: string,
  { targetModel, targetId, limit, offset }: HistoryQuery,
): Promise<HistoryListResponse> {
  const query = new URLSearchParams({
    ...(targetModel && { targetModel }),
    ...(targetId && { targetId }),
    limit: String(limit),
    offset: String(offset),
  });
  const { entries, total } = await api<{
    entries: StoredEntry[];
    total: number;
  }>(`/projects/${projectSlug}/history?${query}`);
  return {
    entries: entries.map((entry) => ({
      ...entry,
      contributors: entry.contributors ?? (entry.person ? [entry.person] : []),
      lastChangedAt: entry.lastChangedAt ?? null,
      restorableTexts: entry.restorableTexts ?? [],
    })),
    total,
  };
}

/**
 * Undoes an entry, and returns a sentence for each thing the undo didn't share
 * with players again. An API from before 0.17.0 sends none.
 */
export async function undoHistoryEntry(
  projectSlug: string,
  entryId: string,
): Promise<string[]> {
  const { notices } = await api<Partial<UndoneEntry>>(
    `/projects/${projectSlug}/history/${entryId}/undo`,
    { method: "POST" },
  );
  return notices ?? [];
}
