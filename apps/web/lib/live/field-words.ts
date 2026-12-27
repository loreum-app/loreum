import { useState } from "react";
import type { FieldDefinition } from "@loreum/types";
import {
  useEntityOptions,
  type EntityOption,
} from "@/components/fields/use-entity-options";
import { formatFieldValue } from "@/lib/field-values";
import type { ConflictWords, OpenConflict } from "./use-meanwhile";

type Column = Pick<FieldDefinition, "key" | "type" | "label">;

const NO_FIELDS: FieldDefinition[] = [];

/** A custom field's value as text, with each cell of a table. */
export function fieldText(
  field: FieldDefinition | undefined,
  value: unknown,
  entities: EntityOption[] | null,
): string {
  const textOf = (of: Column, one: unknown): string =>
    of.type === "entity_ref" && typeof one === "string" && one !== ""
      ? (entities?.find(({ id }) => id === one)?.name ??
        (entities ? "Deleted record" : "..."))
      : formatFieldValue(of, one);
  if (!field) return formatFieldValue(undefined, value);
  if (field.type !== "table" || !Array.isArray(value))
    return textOf(field, value);
  return (value as { cells?: Record<string, unknown> }[])
    .map(({ cells = {} }) =>
      (field.columns ?? [])
        .map((column) => textOf(column, cells[column.key]))
        .filter((text) => text !== "")
        .join(", "),
    )
    .join("\n");
}

/**
 * How a form names custom fields that someone else changed too, for a form
 * whose values are the fields themselves, or hold them under "fields". Pass
 * the form's conflicts to `showing`, which loads the names of linked records.
 */
export function useFieldWords(
  projectSlug: string,
  fields: FieldDefinition[],
): { words: ConflictWords; showing: (conflicts: OpenConflict[]) => void } {
  const [asked, setAsked] = useState(false);
  const { entities } = useEntityOptions(
    projectSlug,
    asked ? fields : NO_FIELDS,
  );
  const fieldAt = (path: string[]) =>
    fields.find(({ key }) => key === path.at(-1));
  return {
    words: {
      keyed: ["fields"],
      label: (path) => fieldAt(path)?.label ?? path.at(-1) ?? "Fields",
      show: (path, value) =>
        fieldText(fieldAt(path), value ?? null, entities) || "Empty",
    },
    showing: (conflicts) => {
      if (conflicts.length > 0 && !asked) setAsked(true);
    },
  };
}
