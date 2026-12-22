import type { LinkedRecord } from "@loreum/references";
import type { EntityType } from "../../generated/prisma/client";
import type { Visibility } from "../world-access/visibility";
import type { FieldDefinition } from "./field-schema";

/*
 * The one rule for how much of a record's sheet a reader sees. Authors see
 * the whole sheet, and so does a player on the characters assigned to them,
 * whose sheets they edit. Other restricted readers (the public wiki, players,
 * and an author viewing the world as a player) see the whole sheet or only
 * the type's summary fields: no sheet fields, no calculated values, and no
 * values kept from removed fields.
 *
 * In a game, the GM decides which characters' sheets players see with two
 * world settings: one for the party's characters and one for NPCs. For every
 * other type, for a story's readers, and for the public wiki, the type's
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
