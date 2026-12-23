"use client";

import type {
  CalculatedValues,
  FieldDefinition,
  TableColumn,
} from "@loreum/types";
import { CalculatedText, FieldSheet } from "@/components/fields/field-sheet";
import {
  fieldsPlacedIn,
  formatFieldValue,
  isEmptyFieldValue,
  orderFieldsBySection,
  type FieldValues,
} from "@/lib/field-values";
import { calculatedField, poolMax } from "@/lib/sheet";

function sampleNumber(field: Pick<FieldDefinition, "format" | "min" | "max">) {
  const sample =
    field.format === "percent"
      ? 0.25
      : field.format === "target"
        ? 3
        : field.format === "signed"
          ? 2
          : 10;
  const low = field.min ?? -Infinity;
  const high = field.max ?? Infinity;
  return Math.min(high, Math.max(low, sample));
}

function sampleCell(column: TableColumn, row: number): unknown {
  switch (column.type) {
    case "text":
      return `${column.label} ${row}`;
    case "number":
      return sampleNumber(column) + row - 1;
    case "dice":
      return row === 1 ? "D6" : "2d6+1";
    case "select":
      return column.options?.[0];
    case "multi_select":
      return column.options?.slice(0, 1);
    case "boolean":
      return row === 1;
    default:
      return undefined;
  }
}

/**
 * Values that show how a sheet reads before any record has them: a number
 * of 10 (or 25%, 3+, +2 by format), a pool 7 of 10, a table of two rows.
 * Links stay empty.
 */
export function sampleValues(fields: readonly FieldDefinition[]): FieldValues {
  const values: FieldValues = {};
  for (const field of fields) {
    switch (field.type) {
      case "text":
        values[field.key] = field.label;
        break;
      case "textarea":
        values[field.key] = `Notes for ${field.label.toLowerCase()}.`;
        break;
      case "number":
        values[field.key] = sampleNumber(field);
        break;
      case "pool":
        if (field.maxFormula !== undefined) values[field.key] = { current: 1 };
        else if (field.poolStyle === "pips") {
          values[field.key] = { current: 2, max: 3 };
        } else values[field.key] = { current: 7, max: 10 };
        break;
      case "dice":
        values[field.key] = "2d6+1";
        break;
      case "boolean":
        values[field.key] = true;
        break;
      case "select":
        values[field.key] = field.options?.[0];
        break;
      case "multi_select":
        values[field.key] = field.options?.slice(0, 2);
        break;
      case "date":
        values[field.key] = "2026-01-01";
        break;
      case "url":
        values[field.key] = "https://example.com";
        break;
      case "table":
        values[field.key] = [1, 2].map((row) => ({
          id: `sample${row}`,
          cells: Object.fromEntries(
            (field.columns ?? [])
              .map((c) => [c.key, sampleCell(c, row)] as const)
              .filter(([, v]) => v !== undefined),
          ),
        }));
        break;
    }
  }
  return values;
}

/**
 * The record page as the drafts lay it out: the summary's filled fields as
 * label and value rows, then the sheet with every field.
 */
export function DesignerPreview({
  schema,
  values,
  calculated,
  linkName,
}: {
  /** The fields that apply to the previewed record. */
  schema: FieldDefinition[];
  values: FieldValues;
  calculated: CalculatedValues;
  /** A linked record's name by id, from the records the preview knows. */
  linkName: (id: string) => string | null;
}) {
  const summary = orderFieldsBySection(fieldsPlacedIn(schema, "summary"));
  const sheet = fieldsPlacedIn(schema, "sheet");
  const valueOf = (field: FieldDefinition): React.ReactNode => {
    if (field.type === "calculated") {
      return (
        <CalculatedText
          value={calculatedField(calculated, field.key)}
          showErrors
        />
      );
    }
    const raw = values[field.key];
    if (isEmptyFieldValue(raw)) return null;
    if (field.type === "entity_ref" && typeof raw === "string") {
      return linkName(raw) ?? "A linked record";
    }
    return (
      formatFieldValue(field, raw, poolMax(field, raw, calculated)) || null
    );
  };

  if (summary.length === 0 && sheet.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        Add a field to see the sheet.
      </p>
    );
  }
  return (
    <div className="space-y-6">
      {summary.length > 0 && (
        <section aria-label="Summary preview">
          <h3 className="eyebrow mb-2 text-muted-foreground">Summary</h3>
          <dl className="divide-y rounded-lg border text-sm">
            {summary.map((field) => (
              <div
                key={field.key}
                className="flex items-baseline justify-between gap-4 px-3 py-2"
              >
                <dt className="text-muted-foreground">{field.label}</dt>
                <dd className="min-w-0 text-right font-medium tabular-nums">
                  {valueOf(field) ?? (
                    <span className="text-muted-foreground/70">—</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {sheet.length > 0 && (
        <section aria-label="Sheet preview">
          <h3 className="eyebrow mb-2 text-muted-foreground">Sheet</h3>
          <FieldSheet
            schema={sheet}
            values={values}
            calculated={calculated}
            showErrors
            renderValue={valueOf}
            renderLink={linkName}
          />
        </section>
      )}
    </div>
  );
}
