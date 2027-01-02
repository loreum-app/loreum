import { formulaLinkReads, type LinkedRecord } from "@loreum/references";
import { QUEST_REF_TARGET } from "@loreum/types";
import { showAsOf } from "../projects/story-cutoff";
import type { Visibility } from "../world-access/visibility";
import type { Prisma } from "../../generated/prisma/client";
import {
  fieldsForKind,
  readFieldSchema,
  type FieldDefinition,
  type FieldEntityRef,
  type LinkedIds,
} from "./field-schema";
import { linkedRecordSeenBy } from "./wiki-sheet";

const entityRefSelect = {
  id: true,
  name: true,
  slug: true,
  type: true,
} as const;

/** The records a sheet links to, loaded once for a read. */
export interface LoadedLinks {
  /** Linked records' fields and values by entity id, for formulas such as `weapon.dps`. */
  links: Map<string, LinkedRecord>;
  /** Linked entities' and quests' names by id, for showing link fields and cells. */
  entities: Map<string, FieldEntityRef>;
}

/**
 * The records that a sheet's link fields and table link cells point at (see
 * linkedIds for the ids of a record's values), in at most three queries
 * whatever the number of links: one for the linked entities, one for the
 * linked quests, and, when a formula of `schema` reads through a link, one
 * for the schemas of the built-in types among them. Fields and values are loaded only when a
 * formula reads through a link. A deleted record is simply absent.
 *
 * Every caller states its reader, so calculated values can't read past the
 * reader's visibility. A record hidden from the reader is not loaded: its
 * link shows as empty and every formula reading through it treats it as
 * empty. A linked record gives formulas only the part of its sheet the
 * reader sees (see sheetSeenBy): a record whose sheet is hidden from the
 * reader gives only its summary fields, and its other values read as empty. A built-in type without a schema row shows
 * its sheet.
 */
export async function loadLinkedRecords(
  db: Prisma.TransactionClient,
  projectId: string,
  schema: readonly FieldDefinition[],
  linked: LinkedIds,
  reader: Visibility,
): Promise<LoadedLinks> {
  const quests = await loadLinkedQuests(db, projectId, linked.quests, reader);
  const ids = linked.entities.filter((id) => !reader.hides(id));
  if (!ids.length) return { links: new Map(), entities: quests };

  const where = { projectId, id: { in: ids } };
  const toEntities = (rows: FieldEntityRef[]) =>
    new Map([
      ...quests,
      // Link fields show a record by the name its reader knows.
      ...rows.map(({ id, name, slug, type }) => {
        const shown = showAsOf(reader.hidden, { id, name, slug, type });
        return [id, shown] as const;
      }),
    ]);
  if (formulaLinkReads(schema).length === 0) {
    const rows = await db.entity.findMany({ where, select: entityRefSelect });
    return { links: new Map(), entities: toEntities(rows) };
  }

  const rows = await db.entity.findMany({
    where,
    select: {
      ...entityRefSelect,
      kind: true,
      character: { select: { customFields: true } },
      location: { select: { customFields: true } },
      organization: { select: { customFields: true } },
      item: {
        select: {
          fields: true,
          itemType: { select: { fieldSchema: true, showSheetOnWiki: true } },
        },
      },
    },
  });
  const entities = toEntities(rows);

  const builtInTypes = [
    ...new Set(rows.map((row) => row.type).filter((type) => type !== "ITEM")),
  ];
  const schemaRows = builtInTypes.length
    ? await db.entityFieldSchema.findMany({
        where: { projectId, entityType: { in: builtInTypes } },
        select: { entityType: true, fieldSchema: true, showSheetOnWiki: true },
      })
    : [];
  const builtInSchemas = new Map(
    schemaRows.map((row) => [row.entityType, readFieldSchema(row.fieldSchema)]),
  );
  const builtInSheetShown = new Map(
    schemaRows.map((row) => [row.entityType, row.showSheetOnWiki]),
  );

  const links = new Map<string, LinkedRecord>();
  for (const row of rows) {
    const fields =
      row.type === "ITEM"
        ? readFieldSchema(row.item?.itemType?.fieldSchema)
        : fieldsForKind(builtInSchemas.get(row.type) ?? [], row.kind);
    const stored =
      row.type === "ITEM"
        ? row.item?.fields
        : (row.character ?? row.location ?? row.organization)?.customFields;
    const record: LinkedRecord = {
      fields,
      values:
        stored && typeof stored === "object" && !Array.isArray(stored)
          ? (stored as Record<string, unknown>)
          : {},
    };
    const sheetShown =
      (row.type === "ITEM"
        ? row.item?.itemType?.showSheetOnWiki
        : builtInSheetShown.get(row.type)) ?? true;
    links.set(row.id, linkedRecordSeenBy(record, reader, row, sheetShown));
  }
  return { links, entities };
}

/** The quests with these ids that the reader sees, by id. */
async function loadLinkedQuests(
  db: Prisma.TransactionClient,
  projectId: string,
  questIds: readonly string[],
  reader: Visibility,
): Promise<Map<string, FieldEntityRef>> {
  const ids = questIds.filter((id) => !reader.hides(id));
  if (!ids.length) return new Map();
  const rows = await db.quest.findMany({
    where: { projectId, id: { in: ids } },
    select: { id: true, name: true, slug: true },
  });
  return new Map(
    rows.map((row) => [row.id, { ...row, type: QUEST_REF_TARGET }]),
  );
}
