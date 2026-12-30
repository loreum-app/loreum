import type {
  HistoryEntry,
  HistoryImport,
  HistoryListResponse,
  UndoneEntry,
  UndoPreview,
} from "@loreum/types";
import { api, ApiError, send } from "@/lib/api";

export interface HistoryQuery {
  targetModel?: string;
  targetId?: string;
  /** Lists what this restore did to each record. */
  restoreId?: string;
  /** Only the entries of this import's records. */
  importId?: string;
  limit: number;
  offset: number;
}

/**
 * What an API from before 0.17.0 doesn't send, or for `undoes` and `import`
 * before 0.19.0, for `restore` and `canRestoreBefore` before 0.21.0, and for
 * `undoing` and an import's `hasProgress` before 0.22.0.
 */
type AddedFields =
  | "contributors"
  | "lastChangedAt"
  | "restorableTexts"
  | "undoes"
  | "restore"
  | "canRestoreBefore"
  | "undoing"
  | "import";
type StoredEntry = Omit<HistoryEntry, AddedFields> &
  Partial<Pick<HistoryEntry, Exclude<AddedFields, "import">>> & {
    import?:
      | (Omit<HistoryImport, "hasProgress"> &
          Partial<Pick<HistoryImport, "hasProgress">>)
      | null;
  };

/**
 * One page of a world's history, newest first. During a deploy or after a
 * rollback the page can be newer than the API, so the fields it lacks are
 * filled in: such an entry was written by one person at one time, the API
 * can't restore its texts, and how many records its undo takes back is unknown.
 */
export async function fetchHistory(
  projectSlug: string,
  { targetModel, targetId, restoreId, importId, limit, offset }: HistoryQuery,
): Promise<HistoryListResponse> {
  const query = new URLSearchParams({
    ...(targetModel && { targetModel }),
    ...(targetId && { targetId }),
    ...(restoreId && { restore: restoreId }),
    ...(importId && { import: importId }),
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
      undoes: entry.undoes ?? null,
      restore: entry.restore ?? null,
      canRestoreBefore: entry.canRestoreBefore ?? false,
      undoing: entry.undoing ?? false,
      import: entry.import ? { hasProgress: false, ...entry.import } : null,
    })),
    total,
  };
}

/**
 * What undoing an entry would stop sharing with players, one sentence each.
 * During a deploy or after a rollback the page can be newer than the API: one
 * without the route answers 404, and its undo stops sharing nothing.
 */
export async function previewUndo(
  projectSlug: string,
  entryId: string,
): Promise<string[]> {
  try {
    const { notices } = await api<UndoPreview>(
      `/projects/${projectSlug}/history/${entryId}/undo`,
    );
    return notices;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return [];
    throw err;
  }
}

/**
 * Undoes an entry, and returns a sentence for each thing the undo didn't share
 * with players again. An API from before the notices sends none, and an answer
 * that can't be read doesn't make the undo a failure.
 */
export async function undoHistoryEntry(
  projectSlug: string,
  entryId: string,
): Promise<string[]> {
  const undone = await send<Partial<UndoneEntry>>(
    `/projects/${projectSlug}/history/${entryId}/undo`,
    { method: "POST" },
  );
  return undone?.notices ?? [];
}
