import {
  type Entity,
  type FamilyPerson,
  MAX_FAMILY_CHANGES,
  type Relationship,
  type SetRelationshipFamiliesRequest,
} from "@loreum/types";
import { api, ApiError, apiWithHistoryEntry } from "@/lib/api";

/**
 * The character a slug leads to, one they had before a rename included, with
 * no family of their own. Null when the reader finds no character there.
 * `world` is the path of the world in the workspace or on the wiki.
 */
export async function loadPerson(
  world: string,
  slug: string,
): Promise<FamilyPerson | null> {
  let entity: Pick<
    Entity,
    "id" | "slug" | "name" | "type" | "imageUrl" | "imageCrop"
  > & { character?: { gender?: string | null } | null };
  try {
    entity = await api(`${world}/entities/${encodeURIComponent(slug)}`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
  if (entity.type !== "CHARACTER") return null;
  const { id, name, imageUrl, imageCrop, character } = entity;
  return {
    id,
    slug: entity.slug,
    name,
    imageUrl,
    imageCrop,
    gender: character?.gender ?? null,
    born: null,
    died: null,
    bornAt: null,
  };
}

type FamilyChanges = SetRelationshipFamiliesRequest["changes"];

/**
 * Sets what relationships mean for the family tree, and calls `onSaved` with
 * the changes and the history entry of each request that saved. Many changes
 * take several requests, and one that fails leaves the ones before it saved.
 */
export async function setFamilies(
  projectSlug: string,
  changes: FamilyChanges,
  onSaved: (saved: FamilyChanges, historyEntryId: string | null) => void,
): Promise<void> {
  for (let from = 0; from < changes.length; from += MAX_FAMILY_CHANGES) {
    const body: SetRelationshipFamiliesRequest = {
      changes: changes.slice(from, from + MAX_FAMILY_CHANGES),
    };
    const { historyEntryId } = await apiWithHistoryEntry<Relationship[]>(
      `/projects/${projectSlug}/relationships/family`,
      { method: "PATCH", body: JSON.stringify(body) },
    );
    onSaved(body.changes, historyEntryId);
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
