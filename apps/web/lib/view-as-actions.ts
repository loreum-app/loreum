/*
 * Starting and stopping "view as a player". Kept apart from view-as.ts,
 * which lib/api.ts reads, so the two modules don't import each other.
 */

import { api } from "@/lib/api";
import { forgetViewAs, reloadWorld, rememberViewAs } from "@/lib/view-as";

const membersPath = (projectSlug: string) =>
  `/projects/${encodeURIComponent(projectSlug)}/members`;

/** Starts viewing the world as a player and reloads it as they see it. */
export async function startViewingAs(
  projectSlug: string,
  memberId: string,
): Promise<void> {
  await api(
    `${membersPath(projectSlug)}/${encodeURIComponent(memberId)}/preview`,
    { method: "PUT" },
  );
  rememberViewAs(projectSlug, memberId);
  reloadWorld(projectSlug);
}

/**
 * Stops viewing the world as a player and reloads it as the author sees it.
 * The preview ends in this tab even when the API can't be reached; its
 * picture cookie then lasts until the browser closes.
 */
export async function stopViewingAs(projectSlug: string): Promise<void> {
  forgetViewAs(projectSlug);
  await api(`${membersPath(projectSlug)}/preview`, { method: "DELETE" }).catch(
    () => undefined,
  );
  reloadWorld(projectSlug);
}
