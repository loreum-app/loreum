"use client";

import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";

interface FieldConfig {
  key: string;
  label: string;
  type: "text" | "select";
  options?: { value: string; label: string }[];
  placeholder?: string;
  /** Apply CSS capitalize to the displayed value. */
  capitalize?: boolean;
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
  const displayOf = (field: FieldConfig) => {
    const raw = values[field.key] ?? "";
    return field.type === "select" && field.options
      ? (field.options.find((o) => o.value === raw)?.label ?? raw)
      : raw;
  };

  const input = (field: FieldConfig) =>
    field.type === "select" && field.options ? (
      <Select
        value={values[field.key] ?? ""}
        onValueChange={(v) => onChange?.(field.key, v ?? "")}
      >
        <SelectTrigger id={`entity-field-${field.key}`} className="w-full">
          <SelectValue
            placeholder={
              field.placeholder ?? `Select ${field.label.toLowerCase()}`
            }
          />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={null}>None</SelectItem>
          {field.options.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
    return (
      <p className="p-4 text-sm text-muted-foreground">
        No details yet. Use Edit to add them.
      </p>
    );
  }
  const row = "flex items-baseline justify-between gap-4 px-4 py-2.5";
  return (
    <dl className="divide-y text-sm">
      {populated.map((field) => (
        <div key={field.key} className={row}>
          <dt className="text-muted-foreground">{field.label}</dt>
          <dd
            className={`text-right font-medium${field.capitalize ? " capitalize" : ""}`}
          >
            {displayOf(field)}
          </dd>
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
