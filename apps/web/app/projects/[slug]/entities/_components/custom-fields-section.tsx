"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Textarea } from "@loreum/ui/textarea";
import { Label } from "@loreum/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@loreum/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";

interface FieldDefinition {
  key: string;
  label: string;
  type: string;
  options?: string[];
  required?: boolean;
  description?: string;
}

/** Custom field values keyed by field key; null clears a value on save. */
export type CustomFieldValues = Record<string, unknown>;

/**
 * The custom field changes to send on save: only fields in the current schema
 * whose value changed, with emptied values as null. The API merges by key, so
 * stored values for fields no longer in the schema are left alone.
 */
export function changedCustomFields(
  schemaKeys: readonly string[],
  original: CustomFieldValues,
  edited: CustomFieldValues,
): CustomFieldValues {
  const changes: CustomFieldValues = {};
  for (const key of schemaKeys) {
    if (!(key in edited)) continue;
    const value = edited[key];
    const empty =
      value === null ||
      value === "" ||
      (Array.isArray(value) && value.length === 0);
    const next = empty ? null : value;
    const before = original[key] ?? null;
    if (JSON.stringify(before) !== JSON.stringify(next)) changes[key] = next;
  }
  return changes;
}

interface CustomFieldsSectionProps {
  projectSlug: string;
  entityType: "CHARACTER" | "LOCATION" | "ORGANIZATION";
  customFields: CustomFieldValues;
  editing: boolean;
  editCustomFields: CustomFieldValues;
  onEditCustomFieldsChange: (fields: CustomFieldValues) => void;
  /** Receives the keys of the loaded schema, for changedCustomFields. */
  onSchemaKeysChange?: (keys: string[]) => void;
  /** "rail": rows inside an entity's side panel, no card. */
  variant?: "card" | "rail";
}

const NO_OPTION = "__none__";

export function CustomFieldsSection({
  projectSlug,
  entityType,
  customFields,
  editing,
  editCustomFields,
  onEditCustomFieldsChange,
  onSchemaKeysChange,
  variant = "card",
}: CustomFieldsSectionProps) {
  const [schema, setSchema] = useState<FieldDefinition[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    api<FieldDefinition[]>(
      `/projects/${projectSlug}/entity-schemas/${entityType}`,
    )
      .then((data) => {
        if (stale) return;
        const fields = Array.isArray(data) ? data : [];
        setSchema(fields);
        setLoadError(null);
        onSchemaKeysChange?.(fields.map((f) => f.key));
      })
      .catch((err) => {
        if (stale) return;
        setLoadError(
          err instanceof ApiError
            ? err.message
            : "Couldn't load the custom fields",
        );
      });
    return () => {
      stale = true;
    };
  }, [projectSlug, entityType, attempt, onSchemaKeysChange]);

  if (loadError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Custom Fields</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-between gap-3 text-sm">
          <span role="alert" className="text-destructive">
            {loadError}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!schema || schema.length === 0) return null;

  if (variant === "rail") {
    const railTitle = (
      <p className="eyebrow border-t px-4 pb-1 pt-3 text-muted-foreground">
        Custom fields
      </p>
    );
    if (editing) {
      return (
        <div>
          {railTitle}
          <div className="space-y-3 p-4 pt-2">
            {schema.map((field) => (
              <FieldInput
                key={field.key}
                field={field}
                value={editCustomFields[field.key]}
                onChange={(v) =>
                  onEditCustomFieldsChange({
                    ...editCustomFields,
                    [field.key]: v,
                  })
                }
              />
            ))}
          </div>
        </div>
      );
    }
    const filled = schema.filter((f) => hasValue(customFields[f.key]));
    if (filled.length === 0) return null;
    return (
      <div>
        {railTitle}
        <dl className="divide-y text-sm">
          {filled.map((field) => (
            <div
              key={field.key}
              className="flex items-baseline justify-between gap-4 px-4 py-2.5"
            >
              <dt className="text-muted-foreground">{field.label}</dt>
              <dd className="text-right font-medium">
                <FieldDisplay field={field} value={customFields[field.key]} />
              </dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }

  if (editing) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Custom Fields</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {schema.map((field) => (
              <FieldInput
                key={field.key}
                field={field}
                value={editCustomFields[field.key]}
                onChange={(v) =>
                  onEditCustomFieldsChange({
                    ...editCustomFields,
                    [field.key]: v,
                  })
                }
              />
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  const fieldsWithValues = schema.filter((f) => hasValue(customFields[f.key]));
  if (fieldsWithValues.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Custom Fields</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm">
          {fieldsWithValues.map((field) => (
            <div key={field.key}>
              <dt className="text-muted-foreground">{field.label}</dt>
              <dd className="font-medium">
                <FieldDisplay field={field} value={customFields[field.key]} />
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function hasValue(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return false;
  return !(Array.isArray(value) && value.length === 0);
}

function asText(value: unknown): string {
  return value === undefined || value === null ? "" : String(value);
}

function FieldInput({
  field,
  value,
  onChange,
}: {
  field: FieldDefinition;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const id = `custom-field-${field.key}`;
  const label = <Label htmlFor={id}>{field.label}</Label>;

  switch (field.type) {
    case "textarea":
      return (
        <div className="col-span-1 sm:col-span-2 space-y-1">
          {label}
          <Textarea
            id={id}
            value={asText(value)}
            onChange={(e) => onChange(e.target.value)}
            rows={3}
            placeholder={field.description}
          />
        </div>
      );
    case "number":
      return (
        <div className="space-y-1">
          {label}
          <Input
            id={id}
            type="number"
            value={asText(value)}
            onChange={(e) =>
              onChange(e.target.value === "" ? null : Number(e.target.value))
            }
            placeholder={field.description}
          />
        </div>
      );
    case "boolean":
      return (
        <div className="flex items-center gap-2 pt-6">
          <input
            id={id}
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={value === true || value === "true"}
            onChange={(e) => onChange(e.target.checked)}
          />
          <Label htmlFor={id}>{field.label}</Label>
        </div>
      );
    case "select":
      return (
        <div className="space-y-1">
          {label}
          <Select
            value={asText(value) || NO_OPTION}
            onValueChange={(v) => onChange(!v || v === NO_OPTION ? null : v)}
          >
            <SelectTrigger id={id}>
              <SelectValue placeholder={field.description || "Select..."} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_OPTION}>None</SelectItem>
              {(field.options ?? []).map((opt) => (
                <SelectItem key={opt} value={opt}>
                  {opt}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      );
    case "multi_select": {
      const selected = Array.isArray(value)
        ? value.filter((v): v is string => typeof v === "string")
        : [];
      return (
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">{field.label}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
            {(field.options ?? []).map((opt) => {
              const optionId = `${id}-${opt}`;
              return (
                <label
                  key={opt}
                  htmlFor={optionId}
                  className="flex items-center gap-1.5 text-sm"
                >
                  <input
                    id={optionId}
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={selected.includes(opt)}
                    onChange={(e) =>
                      onChange(
                        e.target.checked
                          ? [...selected, opt]
                          : selected.filter((s) => s !== opt),
                      )
                    }
                  />
                  {opt}
                </label>
              );
            })}
          </div>
        </fieldset>
      );
    }
    case "date":
      return (
        <div className="space-y-1">
          {label}
          <Input
            id={id}
            type="date"
            value={asText(value)}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      );
    case "url":
      return (
        <div className="space-y-1">
          {label}
          <Input
            id={id}
            type="url"
            value={asText(value)}
            onChange={(e) => onChange(e.target.value)}
            placeholder={field.description || "https://..."}
          />
        </div>
      );
    default:
      return (
        <div className="space-y-1">
          {label}
          <Input
            id={id}
            value={asText(value)}
            onChange={(e) => onChange(e.target.value)}
            placeholder={field.description}
          />
        </div>
      );
  }
}

function FieldDisplay({
  field,
  value,
}: {
  field: FieldDefinition;
  value: unknown;
}) {
  switch (field.type) {
    case "boolean":
      return <>{value === true || value === "true" ? "Yes" : "No"}</>;
    case "url":
      return (
        <a
          href={String(value)}
          target="_blank"
          rel="noopener noreferrer"
          className="hover:underline text-blue-600 dark:text-blue-400"
        >
          {String(value)}
        </a>
      );
    case "multi_select":
      return <>{Array.isArray(value) ? value.join(", ") : String(value)}</>;
    default:
      return <>{String(value)}</>;
  }
}
