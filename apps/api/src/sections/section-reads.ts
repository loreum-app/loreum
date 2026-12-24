import { Prisma, type KnowledgeAudience } from "../../generated/prisma/client";
import type { BoundEvent } from "../timeline/period-bounds";
import { timelineMode } from "../timeline/era-calendar";
import {
  fromOf,
  playersNowOf,
  revealedTo,
  storyMoment,
  type StoryMoment,
} from "../world-access/world-knowledge";
import {
  markerIds,
  sectionFieldsOf,
  sectionMarker,
  type SectionModel,
  type SectionWords,
} from "./section-text";

type Db = Prisma.TransactionClient;

/** The column that names a section's record, by the kind of record. */
export const SECTION_SOURCE = {
  Entity: "entityId",
  LoreArticle: "loreArticleId",
  TimelineEvent: "timelineEventId",
} as const satisfies Record<SectionModel, string>;

/** A section as a reader who may see it reads it. */
export interface ReadableSection {
  id: string;
  /** The record whose text holds it. */
  recordId: string;
  field: string;
  body: string;
}

/** The player whose sections are read, and the records hidden from them. */
export interface SectionReader {
  projectId: string;
  memberId: string | null;
  characterIds: ReadonlySet<string>;
  /** Stands in for the players' present while an author previews. */
  at?: StoryMoment;
  hides: (recordId: string) => boolean;
}

/** A section and one of its grants, with what says whether that is active. */
interface GrantedSectionRow extends ReadableSection {
  audience: KnowledgeAudience;
  characterId: string | null;
  memberId: string | null;
  fromSet: boolean;
  fromDate: string | null;
  fromDateValue: number | null;
  fromEvent: BoundEvent | null;
  timelineMode: string;
  playersNowSet: boolean;
  playersNowDate: string | null;
  playersNowValue: number | null;
  playersNowEvent: BoundEvent | null;
}

/** An event as BoundEvent, or null, from the joined row with this alias. */
const boundEventJson = (alias: "started" | "now") => {
  const event = Prisma.raw(alias);
  return Prisma.sql`CASE WHEN ${event}."id" IS NOT NULL THEN jsonb_build_object(
    'id', ${event}."id", 'name', ${event}."name",
    'date', ${event}."date", 'dateValue', ${event}."dateValue",
    'endDate', ${event}."endDate", 'endDateValue', ${event}."endDateValue"
  ) END`;
};

/**
 * Those of the sections with these ids that the player may see now: granted
 * to them, of records they can see. A grant shows nothing of a hidden
 * record. With `mentioning`, only sections whose words hold one of its
 * strings. This is the one rule for who reads a section; everything a reader
 * gets with a section's words in it comes from here.
 *
 * The words, the grants, their starts, and the players' present are read in
 * one statement, so words are never shown by a grant from before a change
 * that took it back or rewrote them.
 */
export async function readableSections(
  db: Db,
  reader: SectionReader,
  ids: readonly string[],
  mentioning?: readonly string[],
): Promise<ReadableSection[]> {
  if (!ids.length || mentioning?.length === 0) return [];
  const mentions = mentioning
    ? Prisma.sql`AND (${Prisma.join(
        mentioning.map((word) => Prisma.sql`strpos(s."body", ${word}) > 0`),
        " OR ",
      )})`
    : Prisma.empty;
  const rows = await db.$queryRaw<GrantedSectionRow[]>`
    SELECT s."id", s."field", s."body",
      COALESCE(s."entityId", s."loreArticleId", s."timelineEventId") AS "recordId",
      g."audience"::text AS "audience", g."characterId", g."memberId",
      g."fromSet", g."fromDate", g."fromDateValue",
      ${boundEventJson("started")} AS "fromEvent",
      p."timelineMode", p."playersNowSet", p."playersNowDate", p."playersNowValue",
      ${boundEventJson("now")} AS "playersNowEvent"
    FROM "text_sections" s
    JOIN "knowledge_grants" g ON g."sectionId" = s."id"
    JOIN "projects" p ON p."id" = s."projectId"
    LEFT JOIN "timeline_events" started ON started."id" = g."fromEventId"
    LEFT JOIN "timeline_events" now ON now."id" = p."playersNowEventId"
    WHERE s."projectId" = ${reader.projectId}
      AND s."id" IN (${Prisma.join([...ids])}) ${mentions}`;
  const [first] = rows;
  if (!first) return [];
  const mode = timelineMode(first.timelineMode);
  const shown = revealedTo(
    {
      playersNow: playersNowOf(first),
      grants: rows.map((row) => ({
        targetId: row.id,
        audience: row.audience,
        characterId: row.characterId,
        memberId: row.memberId,
        from: storyMoment(fromOf(row), mode),
      })),
    },
    reader,
  );
  // A section has a row for each of its grants.
  const byId = new Map(
    rows.map(({ id, recordId, field, body }) => [
      id,
      { id, recordId, field, body },
    ]),
  );
  return [...byId.values()].filter(
    (section) => shown.has(section.id) && !reader.hides(section.recordId),
  );
}

/** A section as an author reads and writes it, with its record. */
export interface AuthorSection {
  id: string;
  field: string;
  body: string;
  /** How many grants show it to someone. */
  grantCount: number;
}

const AUTHOR_SECTION_SELECT = {
  id: true,
  field: true,
  body: true,
  _count: { select: { knowledgeGrants: true } },
} satisfies Prisma.TextSectionSelect;

/**
 * The sections of these records, for an author, by record id and in the
 * order the text has them.
 */
export async function authorSections(
  db: Db,
  model: SectionModel,
  recordIds: readonly string[],
): Promise<Map<string, AuthorSection[]>> {
  const source = SECTION_SOURCE[model];
  const byRecord = new Map<string, AuthorSection[]>(
    recordIds.map((id) => [id, []]),
  );
  if (!recordIds.length) return byRecord;
  const rows = await db.textSection.findMany({
    where: { [source]: { in: [...recordIds] } },
    select: { ...AUTHOR_SECTION_SELECT, [source]: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  for (const row of rows) {
    const { _count, id, field, body } = row;
    byRecord
      .get((row as unknown as Record<string, string>)[source]!)
      ?.push({ id, field, body, grantCount: _count.knowledgeGrants });
  }
  return byRecord;
}

/**
 * Records as an author reads them: with their `sections`, and a marker at
 * the end of the field for a section whose marker the text has lost. That
 * happens when a release older than 0.15.0 saves the text; the marker lets
 * the author see the words and put them where they belong, or delete them.
 *
 * A section that authors just removed from a text they edit together also has
 * no marker while its room is open. It counts as deleted, so it is left out.
 */
export async function withAuthorSections<T extends { id: string }>(
  db: Db,
  model: SectionModel,
  records: readonly T[],
): Promise<(T & { sections: AuthorSection[] })[]> {
  const ids = records.map((record) => record.id);
  const byRecord = await authorSections(db, model, ids);
  const removed = [...byRecord.values()].some((sections) => sections.length)
    ? await sectionsBeingRemoved(db, model, ids)
    : new Set<string>();
  return records.map((record) => {
    const present = markersOf(model, record);
    const sections = (byRecord.get(record.id) ?? []).filter(
      ({ id }) => !removed.has(id) || present.has(id),
    );
    return { ...record, ...withLostMarkers(model, record, sections), sections };
  });
}

/** One record's texts and sections as withAuthorSections gives them. */
export async function authorSectionsOf(
  db: Db,
  model: SectionModel,
  record: { id: string } & Record<string, string | null>,
): Promise<{
  texts: Record<string, string | null>;
  sections: AuthorSection[];
}> {
  const [read] = await withAuthorSections(db, model, [record]);
  const { sections, ...texts } = read!;
  return { texts: texts as Record<string, string | null>, sections };
}

/**
 * The sections of these records that authors removed from an open text, and
 * whose rows go when its room closes (see TextDocument.removedSectionIds). A
 * text can have one again that this still names.
 */
export async function sectionsBeingRemoved(
  db: Db,
  model: string,
  recordIds: readonly string[],
): Promise<Set<string>> {
  const rows = await db.textDocument.findMany({
    where: {
      model,
      targetId: { in: [...recordIds] },
      removedSectionIds: { isEmpty: false },
    },
    select: { removedSectionIds: true },
  });
  return new Set(rows.flatMap((row) => row.removedSectionIds));
}

/** The ids of the sections that the record's texts have markers for. */
function markersOf(model: SectionModel, record: object): Set<string> {
  const texts = record as Record<string, string | null | undefined>;
  return new Set(
    sectionFieldsOf(model).flatMap((field) => markerIds(texts[field])),
  );
}

/**
 * Records as this reader reads them before redact: an author's with their
 * sections (see withAuthorSections), and another reader's as they are.
 */
export async function withSectionsFor<T extends { id: string }>(
  reader: { restricted: boolean },
  db: Db,
  model: SectionModel,
  records: readonly T[],
): Promise<(T & { sections?: AuthorSection[] })[]> {
  return reader.restricted
    ? [...records]
    : withAuthorSections(db, model, records);
}

/** The record's texts that lack the marker of one of their sections, with it. */
function withLostMarkers<T extends { id: string }>(
  model: SectionModel,
  record: T,
  sections: readonly AuthorSection[],
): Partial<T> {
  if (!sections.length) return {};
  const texts = record as unknown as Record<string, string | null | undefined>;
  const fields = sectionFieldsOf(model);
  // A record listed without all its texts can't show that one is lost.
  if (!fields.every((field) => field in texts)) return {};
  const present = new Set(fields.flatMap((field) => markerIds(texts[field])));
  const out: Record<string, string> = {};
  for (const { id, field } of sections) {
    if (present.has(id)) continue;
    const text = out[field] ?? texts[field];
    out[field] = [...(text ? [text] : []), sectionMarker(id)].join("\n\n");
  }
  return out as Partial<T>;
}

/** The words of sections, by id, for composeSections. */
export function wordsOf(
  sections: readonly { id: string; body: string }[],
): SectionWords {
  const byId = new Map(sections.map((section) => [section.id, section.body]));
  return (id) => byId.get(id);
}
