/**
 * Pictures load through <img> tags, which can't send the view-as header, so
 * while an author previews a world as a player the API also keeps the
 * preview in this cookie, read only by the image route (ImageReadGuard).
 * Its value is "<projectId>.<memberId>"; it grants nothing by itself, since
 * the guard checks that the signed-in person may preview that player.
 */
export const VIEW_AS_COOKIE = "loreum_view_as";

/** Where the cookie is sent: the image route only. */
export const VIEW_AS_COOKIE_PATH = "/v1/images";

export function viewAsCookieValue(projectId: string, memberId: string): string {
  return `${projectId}.${memberId}`;
}

/** The member previewed in this world, from the cookie, or undefined. */
export function viewAsFromCookie(
  cookie: string | undefined,
  projectId: string,
): string | undefined {
  if (!cookie) return undefined;
  const [project, member] = cookie.split(".");
  return project === projectId && member ? member : undefined;
}
