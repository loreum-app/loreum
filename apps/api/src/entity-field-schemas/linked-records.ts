import { formulaLinkReads, type LinkedRecord } from "@loreum/references";
import type { Prisma } from "../../generated/prisma/client";
import {
  fieldsForKind,
  readFieldSchema,
  type FieldDefinition,
  type FieldEntityRef,
} from "./field-schema";
import { summaryOnlyLinkedRecord } from "./wiki-sheet";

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
  /** Linked entities' names by id, for showing link fields and cells. */
  entities: Map<string, FieldEntityRef>;
}

export interface LoadLinksOptions {
  /**
   * Whether a linked record is hidden from the reader (on the public wiki,
   * by the story cutoff). A hidden record is not loaded, so its link shows
   * as empty and every formula that reads through it treats it as empty.
   */
  hidden?: (entityId: string) => boolean;
  /**
   * Loads for the public wiki: a linked record whose type hides its sheet
   * there (showSheetOnWiki off) gives formulas only its summary fields, and
   * its other values read as empty (see summaryOnlyLinkedRecord). A built-in
   * type without a schema row shows its sheet.
   */
  publicWiki?: boolean;
}

/**
 * The records that a sheet's link fields and table link cells point at (see
 * referencedEntityIds for the ids of a record's values), in at most two
 * queries whatever the number of links: one for the linked entities, and,
 * when a formula of `schema` reads through a link, one for the schemas of
 * the built-in types among them. Fields and values are loaded only when a
 * formula reads through a link. A deleted record is simply absent.
 */
export async function loadLinkedRecords(
  db: Prisma.TransactionClient,
  projectId: string,
  schema: readonly FieldDefinition[],
  linkIds: readonly string[],
  options: LoadLinksOptions = {},
): Promise<LoadedLinks> {
  const ids = [...new Set(linkIds)].filter((id) => !options.hidden?.(id));
  if (!ids.length) return { links: new Map(), entities: new Map() };

  const where = { projectId, id: { in: ids } };
  const toEntities = (rows: FieldEntityRef[]) =>
    new Map(
      rows.map((row) => [
        row.id,
        { id: row.id, name: row.name, slug: row.slug, type: row.type },
      ]),
    );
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
    links.set(
      row.id,
      options.publicWiki && !sheetShown
        ? summaryOnlyLinkedRecord(record)
        : record,
    );
  }
  return { links, entities };
}
