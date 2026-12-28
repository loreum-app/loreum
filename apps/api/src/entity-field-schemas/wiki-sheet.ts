import type { LinkedRecord } from "@loreum/references";
import type { EntityType } from "../../generated/prisma/client";
import type { Visibility } from "../world-access/visibility";
import {
  type FieldDefinition,
  fieldsForKind,
  readFieldSchema,
} from "./field-schema";

/*
 * The one rule for how much of a record's sheet a reader sees. Authors see
 * the whole sheet, and so does a player on the characters assigned to them,
 * whose sheets they edit. Other restricted readers (the public wiki, players,
 * and an author viewing the world as a player) see the whole sheet or only
 * the type's summary fields: no sheet fields, no calculated values, and no
 * values kept from removed fields.
 *
 * In a tabletop game, the GM decides which characters' sheets players see with two
 * world settings: one for the party's characters and one for NPCs. For every
 * other type, for readers, and for the public wiki, the type's
 * "Show the sheet on the public wiki" switch (showSheetOnWiki) decides. The
 * wiki's article, a record's page and MCP reads for players, and records
 * read through a formula's link all apply the rule here.
 */

/**
 * A field the public wiki shows while its type's sheet is hidden (the type's
 * showSheetOnWiki switch is off): one placed in the summary that holds a
 * value of its own. Tables are always on the sheet, and calculated fields
 * are left out wherever they are placed.
 */
export function isSummaryField(field: FieldDefinition): boolean {
  return (
    (field.placement ?? "summary") === "summary" &&
    field.type !== "table" &&
    field.type !== "calculated"
  );
}

/** A record's fields and its stored values. */
export interface Sheet {
  fields: FieldDefinition[];
  values: Record<string, unknown>;
}

/** A sheet as one reader sees it (see sheetSeenBy). */
export interface SheetSeen extends Sheet {
  /**
   * Whether the reader sees the whole sheet. Calculated values are worked
   * out only then: a summary pool's maximum may read sheet fields.
   */
  whole: boolean;
}

/** What sheetSeenBy needs to know of the reader. */
export type SheetReader = Pick<
  Visibility,
  "restricted" | "ownCharacters" | "playerSheets"
>;

/** The record a sheet belongs to. */
export interface SheetOwner {
  id: string;
  type: EntityType;
}

/** Whether `reader` sees the whole sheet; see the rule at the top. */
function seesWholeSheet(
  reader: SheetReader,
  record: SheetOwner,
  sheetShown: boolean,
): boolean {
  if (!reader.restricted || reader.ownCharacters.has(record.id)) return true;
  if (record.type === "CHARACTER" && reader.playerSheets) {
    const { partyCharacterIds, party, npcs } = reader.playerSheets;
    return partyCharacterIds.has(record.id) ? party : npcs;
  }
  return sheetShown;
}

/**
 * seesWholeSheet for all characters at once, for a query: whether the reader
 * sees the whole sheet of characters in general, and the ids of those that it
 * is the other way round for.
 */
export function characterSheetsSeen(
  reader: SheetReader,
  sheetShown: boolean,
): { shown: boolean; except: string[] } {
  const { playerSheets } = reader;
  const shown = !reader.restricted || (playerSheets?.npcs ?? sheetShown);
  const candidates = [
    ...reader.ownCharacters,
    ...(playerSheets?.partyCharacterIds ?? []),
  ];
  return {
    shown,
    except: [...new Set(candidates)].filter(
      (id) =>
        seesWholeSheet(reader, { id, type: "CHARACTER" }, sheetShown) !== shown,
    ),
  };
}

/**
 * The part of a record's sheet `reader` sees. `sheetShown` is the record's
 * type's showSheetOnWiki switch; a type without a schema row shows its
 * sheet. Without the whole sheet, only summary fields (see isSummaryField)
 * and their values are kept.
 */
export function sheetSeenBy(
  sheet: Sheet,
  reader: SheetReader,
  record: SheetOwner,
  sheetShown: boolean,
): SheetSeen {
  const whole = seesWholeSheet(reader, record, sheetShown);
  if (whole) return { ...sheet, whole };
  const fields = sheet.fields.filter(isSummaryField);
  const keys = new Set(fields.map((field) => field.key));
  const values = Object.fromEntries(
    Object.entries(sheet.values).filter(([key]) => keys.has(key)),
  );
  return { fields, values, whole };
}

/** The parts of an entity its field values are read from. */
export interface EntityFieldsSource {
  id: string;
  type: EntityType;
  kind: string | null;
  character?: { customFields: unknown } | null;
  location?: { customFields: unknown } | null;
  organization?: { customFields: unknown } | null;
  item?: {
    fields: unknown;
    itemType: { fieldSchema: unknown; showSheetOnWiki: boolean } | null;
  } | null;
}

/** A built-in type's schema row, as entitySheetSeenBy reads it. */
export interface BuiltInSchemaRow {
  fieldSchema: unknown;
  showSheetOnWiki: boolean;
}

/**
 * The part of an entity's sheet `reader` sees (see sheetSeenBy), from its
 * stored values and, for a built-in type, the type's schema row (null when
 * the world never saved one, or for an item).
 */
export function entitySheetSeenBy(
  entity: EntityFieldsSource,
  builtIn: BuiltInSchemaRow | null,
  reader: SheetReader,
): SheetSeen {
  let schema: FieldDefinition[];
  let stored: unknown;
  let sheetShown: boolean;
  if (entity.type === "ITEM") {
    schema = readFieldSchema(entity.item?.itemType?.fieldSchema);
    stored = entity.item?.fields;
    sheetShown = entity.item?.itemType?.showSheetOnWiki ?? true;
  } else {
    schema = fieldsForKind(readFieldSchema(builtIn?.fieldSchema), entity.kind);
    stored = (entity.character ?? entity.location ?? entity.organization)
      ?.customFields;
    sheetShown = builtIn?.showSheetOnWiki ?? true;
  }
  let values =
    stored && typeof stored === "object" && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : {};
  if (entity.type !== "ITEM") {
    // Values kept from another kind stay stored but aren't returned.
    const full = readFieldSchema(builtIn?.fieldSchema);
    const kindKeys = new Set(schema.map((f) => f.key));
    const otherKind = new Set(
      full.filter((f) => !kindKeys.has(f.key)).map((f) => f.key),
    );
    values = Object.fromEntries(
      Object.entries(values).filter(([key]) => !otherKind.has(key)),
    );
  }
  return sheetSeenBy({ fields: schema, values }, reader, entity, sheetShown);
}

/**
 * A linked record as a formula may read it (see sheetSeenBy). Without the
 * whole sheet, its summary fields keep their values and every other field
 * reads as empty, as a record hidden by the story cutoff does. The fields
 * stay defined, so a formula such as `weapon.dps` gives an empty result and
 * not an error, and the linked record's own calculated fields are never
 * worked out from values the reader doesn't see.
 */
export function linkedRecordSeenBy(
  record: LinkedRecord,
  reader: SheetReader,
  owner: SheetOwner,
  sheetShown: boolean,
): LinkedRecord {
  const seen = sheetSeenBy(
    {
      fields: record.fields as FieldDefinition[],
      values: record.values as Record<string, unknown>,
    },
    reader,
    owner,
    sheetShown,
  );
  if (seen.whole) return record;
  const shown = new Set(seen.fields.map((field) => field.key));
  return {
    fields: record.fields.map((field) =>
      shown.has(field.key)
        ? field
        : { key: field.key, label: field.label, type: "text" as const },
    ),
    values: seen.values,
  };
}
