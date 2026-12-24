/*
 * The pages a person opened last in a world, kept in this browser so the
 * search dialog can offer them before anything is typed. They are kept per
 * account and per role: someone who used to write a world and now plays in it
 * does not get the names they saw as its writer. Nothing is kept or offered
 * while an author views the world as a player.
 */

const STORAGE_PREFIX = "loreum:recent-places:";
const MOST = 8;

export interface RecentPlace {
  href: string;
  name: string;
  /** What the page shows, such as "Character" or "Quest". */
  kind: string;
}

/** Whose places in which world. */
export function recentPlacesKey(
  projectId: string,
  userId: string,
  role: string,
): string {
  return `${STORAGE_PREFIX}${projectId}:${userId}:${role}`;
}

const isPlace = (value: unknown): value is RecentPlace => {
  if (typeof value !== "object" || value === null) return false;
  const { href, name, kind } = value as Record<string, unknown>;
  return (
    typeof href === "string" &&
    // Only pages of this site: the stored address becomes a link.
    href.startsWith("/projects/") &&
    typeof name === "string" &&
    typeof kind === "string"
  );
};

/** The places kept under `key`, last opened first. */
export function readRecentPlaces(key: string): RecentPlace[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(stored) ? stored.filter(isPlace).slice(0, MOST) : [];
  } catch {
    // Storage blocked, or not what this file writes.
    return [];
  }
}

/** Puts a place first, in the stead of an earlier visit to the same address. */
export function rememberPlace(key: string, place: RecentPlace): void {
  const others = readRecentPlaces(key).filter(
    ({ href }) => href !== place.href,
  );
  try {
    localStorage.setItem(
      key,
      JSON.stringify([place, ...others].slice(0, MOST)),
    );
  } catch {
    // Storage full or blocked: the dialog shows what it already has.
  }
}

const SECTION_KINDS: [pattern: RegExp, kind: string][] = [
  [/^lore\/[^/]+$/, "Lore"],
  [/^maps\/[^/]+$/, "Map"],
  [/^quests\/conversations\/[^/]+$/, "Conversation"],
  [/^quests\/[^/]+$/, "Quest"],
  [/^storyboard\/plotlines\/[^/]+$/, "Plotline"],
  [/^storyboard\/works\/[^/]+$/, "Work"],
  [/^storyboard\/works\/[^/]+\/scenes\/[^/]+$/, "Scene"],
  [/^entities\/characters\/[^/]+$/, "Character"],
  [/^entities\/locations\/[^/]+$/, "Location"],
  [/^entities\/organizations\/[^/]+$/, "Organization"],
];

/**
 * What the page at `pathname` shows when it is one record's page, or null.
 * `customTypes` names the entity pages of a world's own item types.
 */
export function placeKind(
  projectSlug: string,
  pathname: string,
  customTypes: readonly { slug: string; name: string }[],
): string | null {
  const base = `/projects/${projectSlug}/`;
  if (!pathname.startsWith(base)) return null;
  const rest = pathname.slice(base.length);
  const known = SECTION_KINDS.find(([pattern]) => pattern.test(rest));
  if (known) return known[1];
  const item = /^entities\/([^/]+)\/[^/]+$/.exec(rest);
  if (!item) return null;
  return customTypes.find(({ slug }) => slug === item[1])?.name ?? "Item";
}
