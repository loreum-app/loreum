"use client";

import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { SuggestedValuePicker } from "@/components/fields/suggested-value-picker";
import { optionLabel, type FieldOption } from "@/lib/entity-options";

interface FieldConfig {
  key: string;
  label: string;
  /**
   * Suggested values. The field still stores free text, so a field with
   * suggestions also accepts a typed value; one without is a text input.
   */
  options?: FieldOption[];
  placeholder?: string;
}

interface EntityFactsProps {
  fields: FieldConfig[];
  values: Record<string, string | null | undefined>;
  editing: boolean;
  onChange?: (key: string, value: string) => void;
  /**
   * Read-only rows shown after the fields in rail view, for facts edited
   * elsewhere (e.g. a parent organization link). Hidden while editing.
   */
  extraRows?: { label: string; value: React.ReactNode }[];
}

export type { FieldConfig };

/**
 * An entity's built-in fields as label/value rows in the record's side rail,
 * or as stacked inputs while editing.
 */
export function EntityFacts({
  fields,
  values,
  editing,
  onChange,
  extraRows = [],
}: EntityFactsProps) {
  const displayOf = (field: FieldConfig) =>
    optionLabel(field.options ?? [], values[field.key]);

  const input = (field: FieldConfig) =>
    field.options ? (
      <SuggestedValuePicker
        id={`entity-field-${field.key}`}
        label={field.label}
        options={field.options}
        value={values[field.key] ?? ""}
        onValueChange={(v) => onChange?.(field.key, v)}
        placeholder={field.placeholder}
      />
    ) : (
      <Input
        id={`entity-field-${field.key}`}
        value={values[field.key] ?? ""}
        onChange={(e) => onChange?.(field.key, e.target.value)}
        placeholder={field.placeholder}
      />
    );

  if (editing) {
    return (
      <div className="space-y-3 p-4">
        {fields.map((field) => (
          <div key={field.key} className="space-y-1">
            <Label htmlFor={`entity-field-${field.key}`}>{field.label}</Label>
            {input(field)}
          </div>
        ))}
      </div>
    );
  }
  const populated = fields.filter((f) => values[f.key]);
  if (populated.length === 0 && extraRows.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">No details yet.</p>;
  }
  const row = "flex items-baseline justify-between gap-4 px-4 py-2.5";
  return (
    <dl className="divide-y text-sm">
      {populated.map((field) => (
        <div key={field.key} className={row}>
          <dt className="text-muted-foreground">{field.label}</dt>
          <dd className="text-right font-medium">{displayOf(field)}</dd>
        </div>
      ))}
      {extraRows.map((extra) => (
        <div key={extra.label} className={row}>
          <dt className="text-muted-foreground">{extra.label}</dt>
          <dd className="text-right font-medium">{extra.value}</dd>
        </div>
      ))}
    </dl>
  );
}
