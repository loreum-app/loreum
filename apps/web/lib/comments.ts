import type {
  CommentAudience,
  NoteAudience,
  RecordLabel,
  WorldKind,
} from "@loreum/types";
import { playedAtTable, roleLabel } from "@/lib/members";
import { entityPath } from "@/lib/references";

/**
 * What a comment's audience is called: "To the table" and "To the GM only"
 * in a tabletop game, "To everyone" and "To the authors only" in a story.
 */
export function commentAudienceLabel(
  kind: WorldKind,
  audience: CommentAudience,
): string {
  if (audience === "TABLE")
    return playedAtTable(kind) ? "To the table" : "To everyone";
  return playedAtTable(kind)
    ? "To the GM only"
    : `To the ${authorsInText(kind)} only`;
}

/** "GMs", "authors", or "designers", inside a sentence. */
function authorsInText(kind: WorldKind): string {
  const plural = `${roleLabel(kind, "AUTHOR")}s`;
  return plural === "GMs" ? plural : plural.toLowerCase();
}

/** Who reads a note with this audience. */
export function noteAudienceLabel(
  kind: WorldKind,
  audience: NoteAudience,
): string {
  switch (audience) {
    case "PRIVATE":
      return "Only you";
    case "GM":
      return `You and the ${authorsInText(kind)}`;
    case "PARTY":
      return playedAtTable(kind) ? "The party" : "Everyone in the world";
  }
}

/** The workspace page of a record a comment or note points at. */
export function recordHref(projectSlug: string, record: RecordLabel): string {
  switch (record.model) {
    case "Entity":
      return entityPath(projectSlug, record.entityType, null, record.slug);
    case "LoreArticle":
      return `/projects/${projectSlug}/lore/${record.slug}`;
    case "TimelineEvent":
      return `/projects/${projectSlug}/timeline`;
  }
}

/**
 * Markdown as one line of plain words: [[Name|shown]] reads "shown",
 * [[Name]] reads "Name", and formatting marks are dropped.
 */
export function plainExcerpt(markdown: string, max = 140): string {
  const text = markdown
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>#~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
