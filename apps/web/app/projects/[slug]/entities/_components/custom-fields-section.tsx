"use client";

import { useEffect, useState } from "react";
import type { FieldDefinition } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import type { FieldValues } from "@/lib/field-values";
import { Button } from "@loreum/ui/button";
import { FieldList } from "@/components/fields/field-list";

interface CustomFieldsSectionProps {
  projectSlug: string;
  entityType: "CHARACTER" | "LOCATION" | "ORGANIZATION";
  customFields: FieldValues;
  editing: boolean;
  editCustomFields: FieldValues;
  onEditCustomFieldsChange: (fields: FieldValues) => void;
  /** Receives the keys of the loaded schema, for changedFieldValues. */
  onSchemaKeysChange?: (keys: string[]) => void;
}

/**
 * The project's custom fields for a built-in entity type, loaded from its
 * schema and shown grouped by section, or as typed inputs while editing.
 */
export function CustomFieldsSection({
  projectSlug,
  entityType,
  customFields,
  editing,
  editCustomFields,
  onEditCustomFieldsChange,
  onSchemaKeysChange,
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
      <div>
        <p className="eyebrow border-t px-4 pb-1 pt-3 text-muted-foreground">
          Custom fields
        </p>
        <div className="flex items-center justify-between gap-3 px-4 pb-4 pt-2 text-sm">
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
        </div>
      </div>
    );
  }

  if (!schema) return null;

  return (
    <FieldList
      projectSlug={projectSlug}
      schema={schema}
      stored={customFields}
      editing={editing}
      values={editCustomFields}
      onValuesChange={onEditCustomFieldsChange}
      title="Custom fields"
      idPrefix="custom-field"
    />
  );
}
