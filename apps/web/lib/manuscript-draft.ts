/**
 * Unsaved manuscript text kept in this browser, so closing the tab or losing
 * the connection never loses writing. It is a per-device safety copy: the
 * server copy changes only when the writer saves. Storage can be unavailable
 * (private windows, blocked site data), in which case these do nothing.
 */

export interface LocalDraft {
  text: string;
  /** contentHash of the saved text the draft was written on top of. */
  baseHash: string;
  /** ISO time of the last change. */
  at: string;
  /**
   * The scene's project, so deleting the project removes the draft. Drafts
   * stored before 0.8.1 have none.
   */
  projectId?: string;
}

/** The prefix of every manuscript draft's storage key. */
export const SCENE_DRAFT_PREFIX = "loreum:scene-draft:";

const key = (sceneId: string) => `${SCENE_DRAFT_PREFIX}${sceneId}`;

export function readDraft(sceneId: string): LocalDraft | null {
  try {
    const raw = window.localStorage.getItem(key(sceneId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalDraft>;
    if (
      typeof parsed.text !== "string" ||
      typeof parsed.baseHash !== "string" ||
      typeof parsed.at !== "string"
    ) {
      return null;
    }
    return {
      text: parsed.text,
      baseHash: parsed.baseHash,
      at: parsed.at,
      ...(typeof parsed.projectId === "string" && {
        projectId: parsed.projectId,
      }),
    };
  } catch {
    return null;
  }
}

/**
 * The ids of the records the manuscript draft stored under `storageKey`
 * belongs to: its scene, and its project when the draft records one.
 */
export function manuscriptDraftRecords(storageKey: string): string[] {
  const sceneId = storageKey.slice(SCENE_DRAFT_PREFIX.length);
  const projectId = readDraft(sceneId)?.projectId;
  return projectId ? [sceneId, projectId] : [sceneId];
}

export function writeDraft(sceneId: string, draft: LocalDraft): void {
  try {
    window.localStorage.setItem(key(sceneId), JSON.stringify(draft));
  } catch {
    // Storage full or blocked: the editor still holds the text.
  }
}

export function clearDraft(sceneId: string): void {
  try {
    window.localStorage.removeItem(key(sceneId));
  } catch {
    // Nothing to clear when storage is blocked.
  }
}
