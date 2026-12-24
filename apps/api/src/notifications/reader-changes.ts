import type { Visibility } from "../world-access/visibility";

/**
 * The parts of a record that everyone who can read it sees, by the names
 * its history entries use. A record's secrets, sheet, other names, status
 * changes, and links have rules of their own, so a change to only those is
 * not counted for a player or reader: the count would say that something
 * they can't see exists.
 */
const SEEN_BY_EVERY_READER: Readonly<Record<string, readonly string[]>> = {
  Entity: ["name", "summary", "description", "backstory"],
  LoreArticle: ["title", "content"],
  TimelineEvent: ["name", "date", "description"],
};

/** The history entries a player's or reader's count may include. */
export const READER_CHANGE_MODELS = Object.keys(SEEN_BY_EVERY_READER);

/** The line that stands for a secret section in a text. */
const SECTION_MARKER = /^[ \t]*<!--\s*loreum:section\b[^\n]*-->[ \t]*$/gm;

/**
 * Whether a history entry changed something this player or reader can see.
 * The caller checks that they can read the record now.
 */
export function readerSeesChange(
  visibility: Pick<Visibility, "hidden">,
  entry: {
    targetModel: string;
    targetId: string;
    beforeData: unknown;
    afterData: unknown;
  },
): boolean {
  const after = asRecord(entry.afterData);
  // Deleted, or still secret when the change was made.
  if (!after || after.secret === true) return false;
  const before = asRecord(entry.beforeData);
  if (!before || before.secret === true) return true;
  // At the story cutoff the record goes by an earlier name, so a change of
  // its name now would give away that it has a later one.
  const renamed = visibility.hidden?.asOf.has(entry.targetId) ?? false;
  return (SEEN_BY_EVERY_READER[entry.targetModel] ?? []).some(
    (key) =>
      !(renamed && key === "name") && seen(before[key]) !== seen(after[key]),
  );
}

/** A value as a reader without any secret section sees it, to compare. */
function seen(value: unknown): string {
  if (typeof value !== "string") return JSON.stringify(value ?? null);
  return JSON.stringify(
    value.replace(SECTION_MARKER, "").replace(/\s+/g, " ").trim(),
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
