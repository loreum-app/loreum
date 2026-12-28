import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { SECTION_LIMITS, type SecretSectionInput } from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type { AppConfig } from "../config/app.config";
import {
  assertClientId,
  assertDistinctIds,
  assertIdsUnused,
} from "../quests/row-changes";
import type { SectionsShown, Visibility } from "../world-access/visibility";
import {
  recallReaders,
  rememberReaders,
  reportUnshared,
  type SectionRecord,
} from "./removed-sections";
import { SECTION_SOURCE } from "./section-reads";
import {
  isAuthorsOnlyText,
  keepMarkers,
  keepSections,
  markerIds,
  mentionsSection,
  sectionFieldsOf,
  sectionMarker,
  SharedSectionChanged,
  type SectionModel,
} from "./section-text";

type Db = Prisma.TransactionClient;
type Texts = Record<string, string | null | undefined>;

/** Texts to store, by field: only the fields that were sent. */
export type SectionTexts = Record<string, string | null>;

const WHAT = "secret section";

export interface SaveSectionsInput {
  projectId: string;
  model: SectionModel;
  recordId: string;
  /** The update as sent. Only the fields that can hold sections are read. */
  sent: object;
  sections: readonly SecretSectionInput[] | null | undefined;
  /** Who saves the text. */
  writer: Visibility;
  /**
   * For a text that authors edit together, whose document knows every section
   * the text has. A section of the sent text that has no marker was removed
   * from it, listed or not, and one that comes back can get its readers back
   * (see removed-sections.ts).
   */
  fromSharedText?: boolean;
}

/**
 * Saves the secret sections of a record's text, and returns the texts to
 * store for the fields that were sent. Call it inside the ledger
 * transaction, once the record is locked and before its texts are written.
 *
 * An author's sections are written as sent; one kept is updated in place,
 * because deleting its row deletes who it was granted to. A section is
 * deleted when the author lists it in `sections` and sends its text without
 * its marker. The client doesn't know about a section it neither lists nor
 * marks, such as one another author added since, so that marker is put back.
 * A copied marker is removed, so pasted text never moves or shares a
 * section. For any other writer the markers they can't see are put back.
 */
export async function saveSections(
  db: Db,
  config: AppConfig,
  input: SaveSectionsInput,
): Promise<{ texts: SectionTexts; sectionsChanged: boolean }> {
  const { model, recordId, writer } = input;
  const fields = sectionFieldsOf(model);
  const sent = pickTexts(input.sent, fields);
  if (!Object.keys(sent).length && !input.sections) {
    return { texts: {}, sectionsChanged: false };
  }
  const stored = await storedTexts(db, model, recordId);
  if (writer.restricted) {
    return {
      texts: readerTexts(
        sent,
        stored,
        recordId,
        await writer.sectionsIn(Object.values(stored), db),
      ),
      sectionsChanged: false,
    };
  }
  return saveAuthorSections(db, config, input, sent, stored);
}

/**
 * Saves the secret sections of a record an author just created with its
 * texts, inside the same ledger transaction. Returns the record as stored,
 * without the markers that belong to no section of it.
 */
export async function createSections<T extends { id: string }>(
  db: Db,
  config: AppConfig,
  input: Omit<SaveSectionsInput, "recordId" | "writer">,
  record: T,
): Promise<T> {
  const sent = pickTexts(input.sent, sectionFieldsOf(input.model));
  const { texts } = await saveAuthorSections(
    db,
    config,
    { ...input, recordId: record.id },
    sent,
    sent,
  );
  const changed = Object.fromEntries(
    Object.entries(texts).filter(([field, text]) => text !== sent[field]),
  );
  if (!Object.keys(changed).length) return record;
  await writeTexts(db, input.model, record.id, changed);
  return { ...record, ...(changed as Partial<T>) };
}

async function writeTexts(
  db: Db,
  model: SectionModel,
  id: string,
  texts: SectionTexts,
): Promise<void> {
  switch (model) {
    case "Entity":
      await db.entity.update({ where: { id }, data: texts });
      return;
    case "LoreArticle":
      await db.loreArticle.update({
        where: { id },
        data: { content: texts.content ?? "" },
      });
      return;
    case "TimelineEvent":
      await db.timelineEvent.update({ where: { id }, data: texts });
      return;
  }
}

/** The texts sent for these fields; a field that wasn't sent has none. */
export function pickTexts(
  from: object,
  fields: readonly string[],
): SectionTexts {
  const texts = from as Texts;
  const out: SectionTexts = {};
  for (const field of fields) {
    const text = texts[field];
    if (text !== undefined) out[field] = text;
  }
  return out;
}

async function storedTexts(
  db: Db,
  model: SectionModel,
  id: string,
): Promise<Texts> {
  switch (model) {
    case "Entity":
      return db.entity.findUniqueOrThrow({
        where: { id },
        select: { description: true, backstory: true, notes: true },
      });
    case "LoreArticle":
      return db.loreArticle.findUniqueOrThrow({
        where: { id },
        select: { content: true },
      });
    case "TimelineEvent":
      return db.timelineEvent.findUniqueOrThrow({
        where: { id },
        select: { description: true },
      });
  }
}

/**
 * The texts to store when someone who may not see every section saves them.
 * No refusal here depends on a section they can't see: marker text is
 * refused in any record, and only a section they read can be found changed.
 */
export function readerTexts(
  sent: SectionTexts,
  stored: Texts,
  recordId: string,
  /** What the writer may see of the stored texts' sections. */
  shown: SectionsShown,
): SectionTexts {
  return Object.fromEntries(
    Object.entries(sent).map(([field, text]) => {
      if (text && mentionsSection(text)) {
        throw new ForbiddenException(
          `The ${field} can't contain the text "loreum:section".`,
        );
      }
      try {
        const kept = keepSections({
          stored: stored[field],
          sent: text,
          words: shown(recordId, field),
        });
        // Always null when empty, so an empty answer says nothing.
        return [field, kept || null];
      } catch (error) {
        if (!(error instanceof SharedSectionChanged)) throw error;
        throw new ForbiddenException(
          `Part of the ${field} was shared with you to read, and you can't change it. Put that part back as it was, then save again.`,
        );
      }
    }),
  );
}

interface SectionRow {
  id: string;
  field: string;
  body: string;
}

/** What an author's save writes; see planAuthorSections. */
export interface SectionChanges {
  /** The texts to store: the sent fields, and those a section leaves. */
  texts: SectionTexts;
  created: SecretSectionInput[];
  deleted: SectionRow[];
  /** Sections that get another text or other words. */
  updated: { from: SectionRow; to: SectionRow }[];
}

type AuthorSections = Omit<SaveSectionsInput, "sent" | "writer">;

async function saveAuthorSections(
  db: Db,
  config: AppConfig,
  input: AuthorSections,
  sent: SectionTexts,
  stored: Texts,
): Promise<{ texts: SectionTexts; sectionsChanged: boolean }> {
  const changes = await planAuthorSections(db, config, input, sent, stored);
  await writeSectionChanges(db, input, changes, input.fromSharedText);
  return { texts: changes.texts, sectionsChanged: changesSections(changes) };
}

/** Whether any section is created, deleted, moved, or reworded. */
export function changesSections(changes: SectionChanges): boolean {
  const { created, deleted, updated } = changes;
  return created.length + deleted.length + updated.length > 0;
}

/**
 * What saving an author's `sent` texts and sections over the `stored` texts
 * changes (see saveSections), without writing anything. Throws every refusal
 * of the save.
 */
export async function planAuthorSections(
  db: Db,
  config: AppConfig,
  { model, recordId, sections, fromSharedText = false }: AuthorSections,
  sent: SectionTexts,
  stored: Texts,
): Promise<SectionChanges> {
  const rows: SectionRow[] = await db.textSection.findMany({
    where: { [SECTION_SOURCE[model]]: recordId },
    select: { id: true, field: true, body: true },
  });
  const known = new Map(rows.map((row) => [row.id, row]));
  const wanted = new Map((sections ?? []).map((row) => [row.id, row]));
  const marked = {
    ...stored,
    ...withKeptMarkers(
      sent,
      stored,
      (id) => !fromSharedText && known.has(id) && !wanted.has(id),
    ),
  };
  const fieldOf = fieldsOfSections(marked, known, wanted);
  const texts: SectionTexts = {};
  for (const [field, text = null] of Object.entries(marked)) {
    const kept = text && keepMarkers(text, (id) => fieldOf.get(id) === field);
    // A field that wasn't sent changes when a section is moved out of it.
    if (field in sent || kept !== text) {
      texts[field] =
        kept === "" && text && model !== "LoreArticle" ? null : kept;
    }
  }
  if (sections) assertSections(model, sections, known, fieldOf);

  const created = [...wanted.values()].filter(({ id }) => !known.has(id));
  if (created.length) {
    await assertCanCreate(db, config, created);
  }
  const deleted = rows.filter(
    (row) =>
      (fromSharedText || wanted.has(row.id)) &&
      row.field in sent &&
      !fieldOf.has(row.id),
  );
  const count = rows.length - deleted.length + created.length;
  if (created.length && count > SECTION_LIMITS.sections) {
    throw new BadRequestException(
      `A record can have at most ${SECTION_LIMITS.sections} secret sections.`,
    );
  }

  const gone = new Set(deleted.map((row) => row.id));
  const updated = rows
    .filter((row) => !gone.has(row.id))
    .map((from) => ({
      from,
      to: {
        id: from.id,
        field: fieldOf.get(from.id) ?? from.field,
        body: wanted.get(from.id)?.body ?? from.body,
      },
    }))
    .filter(({ from, to }) => from.field !== to.field || from.body !== to.body);
  return { texts, created, deleted, updated };
}

/** The sections that leave a text that only authors read for another one. */
export function leavingAuthorsText(
  model: SectionModel,
  { updated }: SectionChanges,
): SectionRow[] {
  return updated
    .filter(
      ({ from, to }) =>
        isAuthorsOnlyText(model, from.field) &&
        !isAuthorsOnlyText(model, to.field),
    )
    .map(({ to }) => to);
}

/**
 * Writes the section rows of a plan; the caller stores its texts. With
 * `keepsReaders`, a section that comes back unchanged gets back who could read
 * it when it was removed the same way. A section that leaves a text that only
 * authors read is left shared with nobody (see isAuthorsOnlyText).
 */
export async function writeSectionChanges(
  db: Db,
  record: SectionRecord,
  changes: SectionChanges,
  keepsReaders = false,
): Promise<void> {
  const { created, deleted, updated } = changes;
  const { projectId, model, recordId } = record;
  if (deleted.length) {
    await rememberReaders(db, record, deleted, keepsReaders);
    await db.textSection.deleteMany({
      where: { projectId, id: { in: deleted.map((row) => row.id) } },
    });
  }
  for (const { to } of updated) {
    await db.textSection.update({
      where: { id: to.id, projectId },
      data: { field: to.field, body: to.body },
    });
  }
  const leaving = leavingAuthorsText(model, changes);
  if (leaving.length) {
    const about = {
      projectId,
      sectionId: { in: leaving.map((row) => row.id) },
    };
    const grants = await db.knowledgeGrant.findMany({
      where: about,
      select: { sectionId: true },
    });
    await db.knowledgeGrant.deleteMany({ where: about });
    const shared = new Set(grants.map((grant) => grant.sectionId));
    await reportUnshared(
      db,
      record,
      leaving.filter((row) => shared.has(row.id)),
    );
  }
  if (created.length) {
    await db.textSection.createMany({
      data: created.map(({ id, field, body }) => ({
        id,
        projectId,
        [SECTION_SOURCE[model]]: recordId,
        field,
        body,
      })),
    });
    await recallReaders(db, record, created, keepsReaders);
  }
}

/**
 * The field each section is in, by id. When several fields have its marker,
 * it is the one the author lists it in, or else the one it was already in:
 * the others hold a copy. A marker of no section of this record is left out,
 * such as one copied from another record.
 */
function fieldsOfSections(
  texts: Texts,
  known: ReadonlyMap<string, SectionRow>,
  wanted: ReadonlyMap<string, SecretSectionInput>,
): Map<string, string> {
  const fieldOf = new Map<string, string>();
  for (const [field, text] of Object.entries(texts)) {
    for (const id of markerIds(text)) {
      if (!known.has(id) && !wanted.has(id)) continue;
      const own = wanted.get(id)?.field ?? known.get(id)?.field;
      if (!fieldOf.has(id) || field === own) fieldOf.set(id, field);
    }
  }
  return fieldOf;
}

/** The sent texts with the markers put back that `puts` accepts and no text has. */
function withKeptMarkers(
  sent: SectionTexts,
  stored: Texts,
  puts: (id: string) => boolean,
): SectionTexts {
  const present = new Set(
    Object.values({ ...stored, ...sent }).flatMap((text) => markerIds(text)),
  );
  return Object.fromEntries(
    Object.entries(sent).map(([field, text]) => {
      const lost = new Set(
        markerIds(stored[field]).filter((id) => puts(id) && !present.has(id)),
      );
      return [
        field,
        lost.size
          ? keepSections({
              stored: stored[field],
              sent: text,
              dropped: (id) => !lost.has(id),
            })
          : text,
      ];
    }),
  );
}

function assertSections(
  model: SectionModel,
  sections: readonly SecretSectionInput[],
  known: ReadonlyMap<string, SectionRow>,
  fieldOf: ReadonlyMap<string, string>,
): void {
  assertDistinctIds(WHAT, sections, []);
  const fields = sectionFieldsOf(model);
  for (const { id, field, body } of sections) {
    if (!known.has(id)) assertClientId(WHAT, id);
    if (!fields.includes(field)) {
      throw new BadRequestException(
        `The field "${field}" can't have secret sections. Use ${fields.join(", ")}.`,
      );
    }
    if (mentionsSection(body)) {
      throw new BadRequestException(
        `The ${WHAT} "${id}" can't contain the marker of a secret section.`,
      );
    }
    const at = fieldOf.get(id);
    // A known section whose marker is gone is being deleted.
    if (at === field || (at === undefined && known.has(id))) continue;
    throw new BadRequestException(
      `The ${field} has no marker for the ${WHAT} "${id}". Put the line ${sectionMarker(id)} where the section belongs.`,
    );
  }
}

/**
 * Creating a section is refused while SECRET_SECTIONS_ENABLED is off. A
 * release older than 0.15.0 can't restore a section it undoes or export one,
 * so the deploy turns the setting on once the previous color has drained
 * (see docs/DEPLOYMENT.md).
 */
async function assertCanCreate(
  db: Db,
  config: AppConfig,
  created: readonly SecretSectionInput[],
): Promise<void> {
  if (!config.secretSections.enabled) {
    throw new BadRequestException(
      "Secret sections can't be created on this server yet.",
    );
  }
  assertIdsUnused(
    WHAT,
    await db.textSection.findMany({
      where: { id: { in: created.map((section) => section.id) } },
      select: { id: true },
      take: 1,
    }),
  );
}
