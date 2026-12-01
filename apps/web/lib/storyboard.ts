import type { SceneDraftStatus } from "@loreum/types";

/** Which scenes each chapter holds, in order, with the chapters in order. */
export type Outline = { chapterId: string; sceneIds: string[] }[];

export const DRAFT_STATUSES: { value: SceneDraftStatus; label: string }[] = [
  { value: "outline", label: "Outline" },
  { value: "drafting", label: "Drafting" },
  { value: "revising", label: "Revising" },
  { value: "final", label: "Final" },
];

export function draftStatusLabel(status: SceneDraftStatus): string {
  return DRAFT_STATUSES.find((s) => s.value === status)?.label ?? status;
}

/** "1 word", "1,204 words". */
export function formatWords(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "word" : "words"}`;
}

/** The list with the item at `from` moved to `to`; the input is not changed. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item!);
  return next;
}

/**
 * The list with `id` moved one place earlier (-1) or later (+1); unchanged at
 * either end or when `id` is absent.
 */
export function moveBy(
  ids: readonly string[],
  id: string,
  offset: -1 | 1,
): string[] {
  const from = ids.indexOf(id);
  const to = from + offset;
  if (from === -1 || to < 0 || to >= ids.length) return [...ids];
  return moveItem(ids, from, to);
}

/** The chapter that holds a scene, or null. */
export function chapterOf(outline: Outline, sceneId: string): string | null {
  return outline.find((c) => c.sceneIds.includes(sceneId))?.chapterId ?? null;
}

/**
 * The outline with a scene placed in `toChapterId` at `toIndex` (clamped to
 * the chapter's length), taken out of wherever it was. Unchanged when the
 * scene or chapter is unknown.
 */
export function moveScene(
  outline: Outline,
  sceneId: string,
  toChapterId: string,
  toIndex: number,
): Outline {
  if (
    !chapterOf(outline, sceneId) ||
    !outline.some((c) => c.chapterId === toChapterId)
  ) {
    return outline;
  }
  const without = outline.map((c) => ({
    chapterId: c.chapterId,
    sceneIds: c.sceneIds.filter((id) => id !== sceneId),
  }));
  return without.map((c) => {
    if (c.chapterId !== toChapterId) return c;
    const sceneIds = [...c.sceneIds];
    sceneIds.splice(
      Math.max(0, Math.min(toIndex, sceneIds.length)),
      0,
      sceneId,
    );
    return { chapterId: c.chapterId, sceneIds };
  });
}

/**
 * What to send after a scene moved: the complete new order of the chapter
 * that now holds it. The server moves any listed scene from another chapter
 * and closes the gap there, so one request covers a move between chapters.
 * Null when nothing changed for that scene.
 */
export function sceneOrderRequest(
  before: Outline,
  after: Outline,
  sceneId: string,
): { chapterId: string; sceneIds: string[] } | null {
  const chapterId = chapterOf(after, sceneId);
  if (!chapterId) return null;
  const now = after.find((c) => c.chapterId === chapterId)!.sceneIds;
  const was = before.find((c) => c.chapterId === chapterId)?.sceneIds ?? [];
  if (now.length === was.length && now.every((id, i) => id === was[i])) {
    return null;
  }
  return { chapterId, sceneIds: now };
}

/** Builds an outline from chapters in order and scenes in reading order. */
export function outlineFrom(
  chapters: readonly { id: string }[],
  scenes: readonly { id: string; chapterId: string }[],
): Outline {
  return chapters.map((chapter) => ({
    chapterId: chapter.id,
    sceneIds: scenes.filter((s) => s.chapterId === chapter.id).map((s) => s.id),
  }));
}
