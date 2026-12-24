/*
 * "View as a player": an owner or Author/GM picks one of a world's players,
 * and lib/api.ts sends that player's member id in the VIEW_AS_HEADER on every
 * request about the world. The API then answers as that player and refuses
 * writes. The author can also pick an event, sent in the VIEW_AS_AT_HEADER,
 * to see what the player knows once the story reaches it; without one the API
 * uses the players' present. Both choices are kept per world in
 * sessionStorage, so they last until the tab closes or the author stops.
 * Pictures load through <img> tags, which can't send the headers, so the API
 * also keeps the preview in a cookie for its image route while it lasts.
 */

const STORAGE_PREFIX = "loreum:view-as:";
const AT_STORAGE_PREFIX = "loreum:view-as-at:";

function storageKey(projectSlug: string): string {
  return `${STORAGE_PREFIX}${projectSlug}`;
}

function atStorageKey(projectSlug: string): string {
  return `${AT_STORAGE_PREFIX}${projectSlug}`;
}

/** The member id of the player the world is viewed as, or null. */
export function viewAsMemberId(projectSlug: string): string | null {
  if (typeof sessionStorage === "undefined") return null;
  return sessionStorage.getItem(storageKey(projectSlug));
}

/**
 * The id of the event the world is viewed at, or null for the players'
 * present. Only a world viewed as a player has one.
 */
export function viewAsAtEventId(projectSlug: string): string | null {
  if (viewAsMemberId(projectSlug) === null) return null;
  return sessionStorage.getItem(atStorageKey(projectSlug));
}

/** Loads the world's home page fresh, so every part of it refetches. */
export function reloadWorld(projectSlug: string): void {
  window.location.assign(`/projects/${encodeURIComponent(projectSlug)}`);
}

/** Records the previewed player for this tab (see view-as-actions.ts). */
export function rememberViewAs(projectSlug: string, memberId: string): void {
  sessionStorage.setItem(storageKey(projectSlug), memberId);
  sessionStorage.removeItem(atStorageKey(projectSlug));
}

/** Forgets the previewed player, and the event, for this tab. */
export function forgetViewAs(projectSlug: string): void {
  sessionStorage.removeItem(storageKey(projectSlug));
  sessionStorage.removeItem(atStorageKey(projectSlug));
}

/**
 * Views the world at an event, or at the players' present for null, and loads
 * the world's home page fresh. A full load drops everything the page fetched
 * or cached at the earlier point, so nothing the player doesn't know yet
 * stays on screen.
 */
export function viewWorldAt(projectSlug: string, eventId: string | null): void {
  if (eventId === null) sessionStorage.removeItem(atStorageKey(projectSlug));
  else sessionStorage.setItem(atStorageKey(projectSlug), eventId);
  reloadWorld(projectSlug);
}
