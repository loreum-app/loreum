import { ConflictException } from "@nestjs/common";
import { SPECIES_FIELD_KEY } from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import type { LedgerWriter } from "../audit/audit-ledger.service";
import type { Tx } from "../audit/record-snapshot";
import {
  readFieldSchema,
  type FieldDefinition,
} from "../entity-field-schemas/field-schema";
import {
  characterSheetsSeen,
  entitySheetSeenBy,
  isSummaryField,
} from "../entity-field-schemas/wiki-sheet";
import { shownName } from "../projects/story-cutoff";
import type { Visibility } from "../world-access/visibility";

/*
 * A character's species is text (Character.species) until the world gives
 * characters a link field with the key SPECIES_FIELD_KEY. A character whose
 * link is set stores no text, so old words can't show a species that an
 * author made secret later. Reads put the linked record's name where the
 * text was, for clients and lists that know only the text.
 */

/** The field that links characters to their species, if the world has one. */
export function speciesField(
  characterFields: readonly FieldDefinition[],
): FieldDefinition | undefined {
  return characterFields.find(
    ({ key, type }) => key === SPECIES_FIELD_KEY && type === "entity_ref",
  );
}

/** The id a character's species field links to. The field must be a link. */
export function speciesLinkOf(customFields: unknown): string | null {
  if (!customFields || typeof customFields !== "object") return null;
  const value = (customFields as Record<string, unknown>)[SPECIES_FIELD_KEY];
  return typeof value === "string" && value !== "" ? value : null;
}

export async function characterFields(
  db: Tx,
  projectId: string,
): Promise<FieldDefinition[]> {
  const row = await db.entityFieldSchema.findUnique({
    where: { projectId_entityType: { projectId, entityType: "CHARACTER" } },
    select: { fieldSchema: true },
  });
  return readFieldSchema(row?.fieldSchema);
}

/** How many characters link to each species, by the id they hold. */
async function countLinked(
  db: Tx,
  projectId: string,
): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ species: string; count: number }[]>`
    SELECT c."customFields" ->> ${SPECIES_FIELD_KEY} AS "species",
      count(*)::int AS "count"
    FROM "characters" c
    JOIN "entities" e ON e."id" = c."entityId"
    WHERE e."projectId" = ${projectId}
      AND c."customFields" ->> ${SPECIES_FIELD_KEY} IS NOT NULL
    GROUP BY 1`;
  return new Map(rows.map(({ species, count }) => [species, count]));
}

const charactersLink = (count: number) =>
  count === 1 ? "1 character links" : `${count} characters link`;

/**
 * Why characters' fields can't change from `before` to `after`, or null:
 * without the link field, a linked character would show no species, since it
 * stores no text.
 */
export async function speciesFieldInUse(
  db: Tx,
  projectId: string,
  before: readonly FieldDefinition[],
  after: readonly FieldDefinition[],
): Promise<{ label: string; characters: string } | null> {
  const field = speciesField(before);
  if (!field || speciesField(after)) return null;
  const linked = await countLinked(db, projectId);
  // A link to a deleted record names nothing, so it is no loss.
  const records = await db.entity.findMany({
    where: { projectId, id: { in: [...linked.keys()] } },
    select: { id: true },
  });
  const count = records.reduce((sum, { id }) => sum + linked.get(id)!, 0);
  return count === 0
    ? null
    : { label: field.label, characters: charactersLink(count) };
}

/**
 * What an undo needs to know so that it leaves no character without a
 * species: the character fields before it, and the records it deletes.
 */
export interface SpeciesBeforeUndo {
  fields: readonly FieldDefinition[];
  deleted: readonly { id: string; name: string }[];
}

/**
 * Refuses an undo, once its changes are made, that removed the species field
 * or a species that characters still link to. Characters that the same undo
 * gave their earlier species back don't count.
 */
export async function assertUndoKeepsSpecies(
  tx: Tx,
  projectId: string,
  { fields, deleted }: SpeciesBeforeUndo,
): Promise<void> {
  const linked = deleted.length
    ? await countLinked(tx, projectId)
    : new Map<string, number>();
  for (const { id, name } of deleted) {
    const count = linked.get(id) ?? 0;
    if (count > 0) {
      throw new ConflictException(
        `This change can't be undone: it would delete "${name}", and ${count === 1 ? "1 character was" : `${count} characters were`} linked to it later. Undo that link or change their species first.`,
      );
    }
  }
  const inUse = await speciesFieldInUse(
    tx,
    projectId,
    fields,
    await characterFields(tx, projectId),
  );
  if (inUse) {
    throw new ConflictException(
      `This change can't be undone: it would remove the "${inUse.label}" field, and ${inUse.characters} to a species with it. Clear their species first.`,
    );
  }
}

/**
 * Puts a link to a species record in the place of a character's species text.
 * It does only that, where an entity update also checks every other field and
 * reads the whole record back: adding Species links hundreds of characters.
 * Returns false, and changes nothing, when the text or the link has changed
 * since the caller read `text`.
 */
export async function linkSpeciesText(
  tx: Tx,
  ledger: LedgerWriter,
  {
    projectId,
    entityId,
    text,
    species,
  }: { projectId: string; entityId: string; text: string; species: string },
): Promise<boolean> {
  const before = await ledger.capture(projectId, "Entity", entityId, "update");
  const character = await tx.character.findUnique({
    where: { entityId },
    select: { species: true, customFields: true },
  });
  if (character?.species !== text || speciesLinkOf(character.customFields)) {
    return false;
  }
  await tx.entity.update({
    where: { id: entityId },
    data: {
      updatedAt: new Date(),
      character: {
        update: {
          species: null,
          customFields: {
            ...(character.customFields as Prisma.JsonObject | null),
            [SPECIES_FIELD_KEY]: species,
          } as Prisma.InputJsonObject,
        },
      },
    },
  });
  await ledger.record({
    projectId,
    operation: "UPDATE",
    model: "Entity",
    targetId: entityId,
    before,
  });
  return true;
}

/**
 * A character's species link, as the index characters_species_idx has it. The
 * key is written into the query, because Postgres uses an index over an
 * expression only for the same expression.
 */
const LINKED_SPECIES = Prisma.raw(
  `c."customFields" ->> '${SPECIES_FIELD_KEY}'`,
);

/** How many characters of a species one read lists. */
export const SPECIES_CHARACTERS_PAGE = 50;

/**
 * The characters whose species field links to this record, as `reader` sees
 * them, in the order of the names they go by for the reader; null when there
 * are none. A character hidden from the reader isn't counted, and neither is
 * one whose species they don't see on its sheet (see entitySheetSeenBy).
 */
export async function charactersOfSpecies(
  db: Tx,
  projectId: string,
  speciesId: string,
  reader: Visibility,
  offset = 0,
) {
  const characterType = await characterTypeOf(db, projectId);
  const field = speciesField(readFieldSchema(characterType?.fieldSchema));
  if (!field) return null;
  const goesBy = [...(reader.hidden?.asOf ?? [])];
  const from = Prisma.sql`
    FROM "characters" c
    JOIN "entities" e ON e."id" = c."entityId"
    LEFT JOIN unnest(
      ${goesBy.map(([id]) => id)}::text[],
      ${goesBy.map(([, { name }]) => name)}::text[]
    ) AS "goesBy"("id", "name") ON "goesBy"."id" = e."id"
    WHERE ${LINKED_SPECIES} = ${speciesId}
      AND e."projectId" = ${projectId}
      ${shownTo(reader)}
      ${speciesShownTo(reader, field, characterType?.showSheetOnWiki ?? true)}`;
  const [counted] = await db.$queryRaw<{ total: number }[]>`
    SELECT count(*)::int AS "total" ${from}`;
  const { total } = counted!;
  if (!total) return null;
  const page = await db.$queryRaw<{ id: string }[]>`
    SELECT e."id" ${from}
    ORDER BY COALESCE("goesBy"."name", e."name"), e."id"
    LIMIT ${SPECIES_CHARACTERS_PAGE} OFFSET ${offset}`;
  const characters = new Map(
    (
      await db.entity.findMany({
        where: { projectId, id: { in: page.map(({ id }) => id) } },
        select: {
          id: true,
          name: true,
          slug: true,
          type: true,
          summary: true,
          imageUrl: true,
        },
      })
    ).map((character) => [character.id, character]),
  );
  return {
    total,
    characters: page.flatMap(({ id }) => characters.get(id) ?? []),
  };
}

/** The entities `e` that the reader sees; see Visibility.shows. */
function shownTo(reader: Visibility): Prisma.Sql {
  const { hidden, shownSecrets } = reader;
  if (!hidden) return Prisma.empty;
  const secretsShown = [
    ...(typeof shownSecrets === "object" ? shownSecrets : []),
    ...reader.ownCharacters,
  ];
  return Prisma.sql`
    AND e."id" <> ALL(${[...hidden.entities]}::text[])
    AND (NOT e."secret"
      OR e."id" = ANY(${secretsShown}::text[]))`;
}

/**
 * The characters `e` on whose sheet the reader sees the species field; the
 * same rule as entitySheetSeenBy, for all characters at once.
 */
function speciesShownTo(
  reader: Visibility,
  field: FieldDefinition,
  sheetShown: boolean,
): Prisma.Sql {
  const ofKind =
    field.kind === undefined
      ? Prisma.empty
      : Prisma.sql`AND e."kind" = ${field.kind}`;
  if (isSummaryField(field)) return ofKind;
  const { shown, except } = characterSheetsSeen(reader, sheetShown);
  return shown
    ? Prisma.sql`${ofKind} AND e."id" <> ALL(${except}::text[])`
    : Prisma.sql`${ofKind} AND e."id" = ANY(${except}::text[])`;
}

/** The characters' schema row, as entitySheetSeenBy reads it. */
function characterTypeOf(db: Tx, projectId: string) {
  return db.entityFieldSchema.findUnique({
    where: { projectId_entityType: { projectId, entityType: "CHARACTER" } },
    select: { fieldSchema: true, showSheetOnWiki: true },
  });
}

type WithSpecies = {
  id: string;
  kind: string | null;
  character: {
    species: string | null;
    customFields: Prisma.JsonValue;
  } | null;
};

/**
 * The rows with each linked species' name in `character.species`, as
 * `reader` sees it: null for a record hidden from them, and the name it goes
 * by at the story cutoff. A link the reader doesn't see on the character's
 * sheet (see entitySheetSeenBy) gives no name either.
 */
export async function withSpeciesNames<T extends WithSpecies>(
  db: Tx,
  projectId: string,
  rows: readonly T[],
  reader: Visibility,
): Promise<T[]> {
  if (!rows.some((row) => speciesLinkOf(row.character?.customFields))) {
    return [...rows];
  }
  const characterType = await characterTypeOf(db, projectId);
  if (!speciesField(readFieldSchema(characterType?.fieldSchema))) {
    return [...rows];
  }
  const links = new Map<string, string>();
  for (const { id, kind, character } of rows) {
    if (!character) continue;
    const { fields, values } = entitySheetSeenBy(
      { id, type: "CHARACTER", kind, character },
      characterType,
      reader,
    );
    const link = speciesField(fields) && speciesLinkOf(values);
    if (link) links.set(id, link);
  }
  const names = new Map(
    (
      await db.entity.findMany({
        where: { projectId, id: { in: [...new Set(links.values())] } },
        select: { id: true, name: true },
      })
    ).map((entity) => [
      entity.id,
      reader.hides(entity.id) ? null : shownName(reader.hidden, entity),
    ]),
  );
  return rows.map((row) => {
    const link = links.get(row.id);
    if (!row.character || !link) return row;
    return {
      ...row,
      character: {
        ...row.character,
        // A deleted record has no name, and text can be written again.
        species: names.has(link) ? names.get(link)! : row.character.species,
      },
    };
  });
}
