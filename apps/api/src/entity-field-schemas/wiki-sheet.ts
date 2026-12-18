import type { LinkedRecord } from "@loreum/references";
import type { FieldDefinition } from "./field-schema";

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

/**
 * A linked record as a formula on the public wiki may read it when the
 * record's type hides its sheet: its summary fields keep their values, and
 * every other field reads as empty, as a record hidden by the story cutoff
 * does. The fields stay defined, so a formula such as `weapon.dps` gives an
 * empty result and not an error, and the linked record's own calculated
 * fields are never worked out from values the wiki doesn't show.
 */
export function summaryOnlyLinkedRecord(record: LinkedRecord): LinkedRecord {
  const shown = new Set<string>();
  const fields = record.fields.map((field) => {
    if (isSummaryField(field as FieldDefinition)) {
      shown.add(field.key);
      return field;
    }
    return { key: field.key, label: field.label, type: "text" as const };
  });
  const values = Object.fromEntries(
    Object.entries(record.values).filter(([key]) => shown.has(key)),
  );
  return { fields, values };
}
