/*
 * "View as a player": an owner or Author/GM picks one of a world's players,
 * and lib/api.ts sends that player's member id in the VIEW_AS_HEADER on every
 * request about the world. The API then answers as that player and refuses
 * writes. The choice is kept per world in sessionStorage, so it lasts until
 * the tab closes or the author stops it. Pictures load through <img> tags,
 * which can't send the header, so the API also keeps the preview in a
 * cookie for its image route while it lasts.
 */

const STORAGE_PREFIX = "loreum:view-as:";

function storageKey(projectSlug: string): string {
  return `${STORAGE_PREFIX}${projectSlug}`;
}

/** The member id of the player the world is viewed as, or null. */
export function viewAsMemberId(projectSlug: string): string | null {
  if (typeof sessionStorage === "undefined") return null;
  return sessionStorage.getItem(storageKey(projectSlug));
}

/** Loads the world's home page fresh, so every part of it refetches. */
export function reloadWorld(projectSlug: string): void {
  window.location.assign(`/projects/${encodeURIComponent(projectSlug)}`);
}

/** Records the previewed player for this tab (see view-as-actions.ts). */
export function rememberViewAs(projectSlug: string, memberId: string): void {
  sessionStorage.setItem(storageKey(projectSlug), memberId);
}

/** Forgets the previewed player for this tab. */
export function forgetViewAs(projectSlug: string): void {
  sessionStorage.removeItem(storageKey(projectSlug));
}
