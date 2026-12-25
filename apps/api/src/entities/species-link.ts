import { SPECIES_FIELD_KEY } from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type { LedgerWriter } from "../audit/audit-ledger.service";
import type { Tx } from "../audit/record-snapshot";
import {
  readFieldSchema,
  type FieldDefinition,
} from "../entity-field-schemas/field-schema";
import { entitySheetSeenBy } from "../entity-field-schemas/wiki-sheet";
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
  const characterType = await db.entityFieldSchema.findUnique({
    where: { projectId_entityType: { projectId, entityType: "CHARACTER" } },
    select: { fieldSchema: true, showSheetOnWiki: true },
  });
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
