import type { Prisma } from "../../generated/prisma/client";
import type { SourceModel } from "./reference-index";

/**
 * The text fields the public wiki serves, per record type. Anything not listed
 * is private: references written there never appear in public backlinks, and
 * records of a type with no listed fields (chapters, scenes) never appear as
 * public sources at all. Entity secrets and notes, character voice notes,
 * scene prose and style notes, and chapter notes are deliberately absent; scene
 * descriptions are public because work pages show them. A work can publish
 * its manuscript on its wiki page, but references in that prose stay out of
 * public backlinks: publishing is per work, and this list is per field.
 *
 * This is the single allow-list; the public wiki service should read it too
 * so the two can't drift apart.
 */
export const PUBLIC_REFERENCE_FIELDS = {
  Entity: ["summary", "description", "backstory"],
  LoreArticle: ["content", "infobox"],
  TimelineEvent: ["description"],
  Plotline: ["description", "thematicStatement"],
  PlotPoint: ["description"],
  Work: ["synopsis"],
  Chapter: [],
  Scene: ["description"],
  // Quests aren't on the public wiki; see PLAYER_REFERENCE_WHERE.
  Quest: [],
  Conversation: [],
} as const satisfies Record<SourceModel, readonly string[]>;

/**
 * A list-valued field stores each entry as its own reference field,
 * "<field>.<index>" (an article's infobox values are "infobox.0", ...).
 * Privacy is decided by the field the entry belongs to.
 */
export function baseReferenceField(field: string): string {
  return field.split(".")[0]!;
}

export function isPublicReferenceField(
  model: SourceModel,
  field: string,
): boolean {
  return (PUBLIC_REFERENCE_FIELDS[model] as readonly string[]).includes(
    baseReferenceField(field),
  );
}

/** Restricts a content_references query to fields the public wiki serves. */
export const PUBLIC_REFERENCE_WHERE: Prisma.ContentReferenceWhereInput = {
  OR: Object.entries(PUBLIC_REFERENCE_FIELDS)
    .filter(([, fields]) => fields.length > 0)
    .map(([sourceModel, fields]) => ({
      sourceModel,
      OR: [
        { field: { in: [...fields] } },
        ...fields.map((field) => ({ field: { startsWith: `${field}.` } })),
      ],
    })),
};

/**
 * Restricts a content_references query to fields a player reads: those the
 * public wiki serves, and a quest's summary. Callers leave out quests that
 * aren't shown to players, as they do any other hidden source.
 */
export const PLAYER_REFERENCE_WHERE: Prisma.ContentReferenceWhereInput = {
  OR: [PUBLIC_REFERENCE_WHERE, { sourceModel: "Quest", field: "summary" }],
};
