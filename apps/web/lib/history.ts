import type { UndoneEntry, UndoPreview } from "@loreum/types";
import { api, ApiError } from "@/lib/api";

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
 * with players again. An API from before the notices sends none.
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
