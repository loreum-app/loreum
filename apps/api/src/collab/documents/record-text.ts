import type { Prisma } from "../../../generated/prisma/client";
import { authorSectionsOf } from "../../sections/section-reads";
import { isSectionModel, markerIds } from "../../sections/section-text";
import type { TextRoom } from "../room";

type Db = Prisma.TransactionClient;

export interface TextSectionBody {
  id: string;
  body: string;
}

/** One field's text as its shared document holds it. */
export interface RecordText {
  text: string;
  /** The secret sections the text has markers for; none for other texts. */
  sections: TextSectionBody[];
}

/**
 * The room's text as an author reads it now, or null when its record is
 * gone. A section whose marker the text has lost has one at the end, as in
 * the author's form (see authorSectionsOf).
 */
export async function readRecordText(
  db: Db,
  room: TextRoom,
): Promise<RecordText | null> {
  const record = await readTexts(db, room);
  if (!record) return null;
  if (!canHaveSections(room)) {
    return { text: record[room.field] ?? "", sections: [] };
  }
  const { texts, sections } = await authorSectionsOf(db, room.model, {
    ...record,
    id: room.id,
  });
  const text = texts[room.field] ?? "";
  return {
    text,
    sections: shownSections(
      text,
      sections.filter(({ field }) => field === room.field),
    ),
  };
}

/**
 * The secret sections that the record's texts have markers for, by the field
 * that has them. Empty when the record is gone.
 */
export async function markersByField(
  db: Db,
  room: TextRoom,
): Promise<Map<string, Set<string>>> {
  const texts = (await readTexts(db, room)) ?? {};
  return new Map(
    Object.entries(texts).map(([field, text]) => [
      field,
      new Set(markerIds(text)),
    ]),
  );
}

/** The sections that `text` has markers for, always in the same order. */
export function shownSections(
  text: string,
  sections: readonly TextSectionBody[],
): TextSectionBody[] {
  const marked = new Set(markerIds(text));
  return sections
    .filter(({ id }) => marked.has(id))
    .map(({ id, body }) => ({ id, body }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

export function sameText(a: RecordText, b: RecordText): boolean {
  return (
    a.text === b.text &&
    a.sections.length === b.sections.length &&
    a.sections.every(
      ({ id, body }, at) =>
        id === b.sections[at]!.id && body === b.sections[at]!.body,
    )
  );
}

/** Whether the room's text can hold secret sections. */
export function canHaveSections(
  room: TextRoom,
): room is TextRoom & { model: "Entity" | "LoreArticle" } {
  return isSectionModel(room.model);
}

/** Every text of the record that can be edited together. */
async function readTexts(
  db: Db,
  { model, id, projectId }: TextRoom,
): Promise<Record<string, string | null> | null> {
  const where = { id, projectId };
  switch (model) {
    case "Entity":
      return db.entity.findFirst({
        where,
        select: { description: true, backstory: true, notes: true },
      });
    case "LoreArticle":
      return db.loreArticle.findFirst({ where, select: { content: true } });
    case "Scene":
      return db.scene.findFirst({ where, select: { content: true } });
    case "Plotline":
      return db.plotline.findFirst({
        where,
        select: { description: true, thematicStatement: true },
      });
    case "Work":
      return db.work.findFirst({ where, select: { synopsis: true } });
    default:
      throw new Error(`${model} has no text to edit together`);
  }
}
