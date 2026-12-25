import {
  MAX_FAMILY_CHANGES,
  type Relationship,
  type SetRelationshipFamiliesRequest,
} from "@loreum/types";
import { api, apiWithHistoryEntry } from "@/lib/api";

/**
 * Sets what relationships mean for the family tree, and calls `onSaved` with
 * the history entry of each request that saved. Many changes take several
 * requests, and one that fails leaves the ones before it saved.
 */
export async function setFamilies(
  projectSlug: string,
  changes: SetRelationshipFamiliesRequest["changes"],
  onSaved: (historyEntryId: string | null) => void,
): Promise<void> {
  for (let from = 0; from < changes.length; from += MAX_FAMILY_CHANGES) {
    const body: SetRelationshipFamiliesRequest = {
      changes: changes.slice(from, from + MAX_FAMILY_CHANGES),
    };
    const { historyEntryId } = await apiWithHistoryEntry<Relationship[]>(
      `/projects/${projectSlug}/relationships/family`,
      { method: "PATCH", body: JSON.stringify(body) },
    );
    onSaved(historyEntryId);
  }
}

/** Undoes history entries, the latest first. */
export async function undoEntries(
  projectSlug: string,
  historyEntryIds: readonly string[],
): Promise<void> {
  for (const id of [...historyEntryIds].reverse()) {
    await api(`/projects/${projectSlug}/history/${id}/undo`, {
      method: "POST",
    });
  }
}
