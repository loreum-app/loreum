"use client";

import { useEffect, useState } from "react";
import type { FieldDefinition } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import {
  changedFieldValues,
  retiredFieldKeys,
  type FieldValues,
} from "@/lib/field-values";
import { Button } from "@loreum/ui/button";
import { FieldList } from "@/components/fields/field-list";
import {
  SectionEditButton,
  SectionForm,
  useSectionEdit,
} from "@/components/workspace/section-edit";

interface CustomFieldsSectionProps {
  projectSlug: string;
  entityType: "CHARACTER" | "LOCATION" | "ORGANIZATION";
  /** The values as stored. */
  customFields: FieldValues;
  /** From sectionDraftKey. */
  draftKey: string;
  /** Receives only the fields the user changed, emptied ones as null. */
  onSave: (changes: FieldValues) => Promise<void>;
}

/**
 * The project's custom fields for a built-in entity type, loaded from its
 * schema and shown grouped by section, as its own section of the rail.
 */
export function CustomFieldsSection({
  projectSlug,
  entityType,
  customFields,
  draftKey,
  onSave,
}: CustomFieldsSectionProps) {
  const [schema, setSchema] = useState<FieldDefinition[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const section = useSectionEdit<FieldValues>({
    draftKey,
    initial: customFields,
    onSave: async (edited) => {
      const changes = changedFieldValues(
        (schema ?? []).map((f) => f.key),
        customFields,
        edited,
      );
      if (Object.keys(changes).length > 0) await onSave(changes);
    },
  });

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
  }, [projectSlug, entityType, attempt]);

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
  if (
    schema.length === 0 &&
    retiredFieldKeys(schema, customFields).length === 0
  )
    return null;

  const list = (
    <FieldList
      projectSlug={projectSlug}
      schema={schema}
      stored={customFields}
      editing={section.editing}
      values={section.values}
      onValuesChange={section.setValues}
      emptyText="No values yet."
      idPrefix="custom-field"
    />
  );

  return (
    <div className="border-t">
      <div className="flex min-h-10 items-center justify-between gap-3 pl-4 pr-2 pt-1">
        <p className="eyebrow text-muted-foreground">Custom fields</p>
        <SectionEditButton section={section} label="custom fields" />
      </div>
      {section.editing ? (
        <SectionForm section={section} footerClassName="-mt-1 px-4 pb-4">
          {list}
        </SectionForm>
      ) : (
        list
      )}
    </div>
  );
}
