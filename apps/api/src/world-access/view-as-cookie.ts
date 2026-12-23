import type { ViewAs } from "./world-viewer";

/**
 * Pictures load through <img> tags, which can't send the view-as header, so
 * while an author previews a world as a player the API also keeps the
 * preview in this cookie, read only by the image route (ImageReadGuard).
 * Its value is "<projectId>.<memberId>", with ".<eventId>" after it while
 * the preview is at a point in the story. It grants nothing by itself, since
 * the guard checks that the signed-in person may preview that player.
 */
export const VIEW_AS_COOKIE = "loreum_view_as";

/** Where the cookie is sent: the image route only. */
export const VIEW_AS_COOKIE_PATH = "/v1/images";

export function viewAsCookieValue(projectId: string, viewAs: ViewAs): string {
  return [projectId, viewAs.memberId, viewAs.atEventId]
    .filter((part) => part !== undefined)
    .join(".");
}

/** The preview of this world, from the cookie, or undefined. */
export function viewAsFromCookie(
  cookie: string | undefined,
  projectId: string,
): ViewAs | undefined {
  if (!cookie) return undefined;
  const [project, memberId, atEventId] = cookie.split(".");
  if (project !== projectId || !memberId) return undefined;
  return { memberId, ...(atEventId && { atEventId }) };
}
