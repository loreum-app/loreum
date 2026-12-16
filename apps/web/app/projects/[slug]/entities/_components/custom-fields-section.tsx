"use client";

import { useEffect, useState } from "react";
import type { FieldDefinition } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import {
  changedFieldValues,
  fieldsPlacedIn,
  retiredFieldKeys,
  type FieldValues,
} from "@/lib/field-values";
import { Button } from "@loreum/ui/button";
import { AddFieldButton } from "@/components/fields/add-field-button";
import { FieldList } from "@/components/fields/field-list";
import { SheetSection } from "@/components/workspace/sheet-section";
import {
  SectionEditButton,
  SectionForm,
  useSectionEdit,
} from "@/components/workspace/section-edit";
import { useWorldReadOnly } from "@/lib/project-context";

interface CustomFieldsSectionProps {
  projectSlug: string;
  entityType: "CHARACTER" | "LOCATION" | "ORGANIZATION";
  /** Plural name of the type, e.g. "Characters", for the field schema dialog. */
  entityTypeLabel: string;
  /** The values as stored. */
  customFields: FieldValues;
  /** The entity's kind; only fields without a kind or of this kind show. */
  kind: string | null;
  /** Saves a new kind (null for none). */
  onKindChange: (kind: string | null) => Promise<void>;
  /** From sectionDraftKey. */
  draftKey: string;
  /** Receives only the fields the user changed, emptied ones as null. */
  onSave: (changes: FieldValues) => Promise<void>;
  /** Heading of the sheet in the main column, e.g. "Character sheet". */
  sheetTitle: string;
  /**
   * Lays out the page with the two parts: `summary` for the rail and
   * `sheet` for the main column, null when the type has no sheet fields.
   */
  children: (parts: CustomFieldParts) => React.ReactNode;
}

export interface CustomFieldParts {
  summary: React.ReactNode;
  sheet: React.ReactNode;
}

/**
 * The project's custom fields for a built-in entity type, loaded from its
 * schema and shown grouped by section. Summary fields form their own section
 * of the rail, which ends with a button that adds fields to the type, so the
 * first custom field can be created from any record. Sheet fields form a
 * sheet in the main column. Both parts are edited and saved as one section,
 * so the page receives them through `children` to place them.
 */
export function CustomFieldsSection({
  projectSlug,
  entityType,
  entityTypeLabel,
  customFields,
  kind,
  onKindChange,
  draftKey,
  onSave,
  sheetTitle,
  children,
}: CustomFieldsSectionProps) {
  const [fullSchema, setFullSchema] = useState<FieldDefinition[] | null>(null);
  const [kinds, setKinds] = useState<string[]>([]);
  const [kindError, setKindError] = useState<string | null>(null);
  // Fields of another kind don't apply; their stored values are kept.
  const schema =
    fullSchema &&
    fullSchema.filter((f) => f.kind === undefined || f.kind === kind);
  const shownValues = fullSchema
    ? Object.fromEntries(
        Object.entries(customFields).filter(
          ([key]) =>
            !fullSchema.some(
              (f) => f.key === key && f.kind !== undefined && f.kind !== kind,
            ),
        ),
      )
    : customFields;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const readOnly = useWorldReadOnly();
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
    Promise.all([
      api<FieldDefinition[]>(
        `/projects/${projectSlug}/entity-schemas/${entityType}`,
      ),
      api<string[]>(
        `/projects/${projectSlug}/entity-schemas/${entityType}/kinds`,
      ),
    ])
      .then(([data, storedKinds]) => {
        if (stale) return;
        setFullSchema(Array.isArray(data) ? data : []);
        setKinds(Array.isArray(storedKinds) ? storedKinds : []);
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
    return children({
      sheet: null,
      summary: (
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
      ),
    });
  }

  if (!schema) return children({ summary: null, sheet: null });

  // A read-only world refuses writes, so the kind shows as text there.
  const kindRow = readOnly ? (
    kind ? (
      <div className="flex items-center justify-between gap-3 px-4 pt-2 text-sm">
        <span className="text-muted-foreground">Kind</span>
        <span className="font-medium">{kind}</span>
      </div>
    ) : null
  ) : kinds.length > 0 || kind ? (
    <div className="flex items-center justify-between gap-3 px-4 pt-2 text-sm">
      <label htmlFor="entity-kind" className="text-muted-foreground">
        Kind
      </label>
      <select
        id="entity-kind"
        className="rounded-md border bg-background px-2 py-1 text-sm"
        value={kind ?? ""}
        onChange={(e) => {
          setKindError(null);
          onKindChange(e.target.value || null).catch((err: unknown) =>
            setKindError(
              err instanceof ApiError
                ? err.message
                : "Couldn't change the kind",
            ),
          );
        }}
      >
        <option value="">None</option>
        {kinds.map((k) => (
          <option key={k} value={k}>
            {k}
          </option>
        ))}
      </select>
    </div>
  ) : null;
  const kindAlert = kindError ? (
    <p role="alert" className="px-4 pt-1 text-sm text-destructive">
      {kindError}
    </p>
  ) : null;

  const addFieldButton = (
    <AddFieldButton
      projectSlug={projectSlug}
      target={{ kind: "builtIn", entityType }}
      entityTypeLabel={entityTypeLabel}
      // The editor may have added, changed, or removed fields.
      onClosed={() => setAttempt((n) => n + 1)}
    />
  );

  // The rail lists summary fields, and retired values whatever their field's
  // placement was.
  const hasSummary =
    fieldsPlacedIn(schema, "summary").length > 0 ||
    retiredFieldKeys(fullSchema ?? [], shownValues).length > 0;

  const sheet = (
    <SheetSection
      title={sheetTitle}
      section={section}
      projectSlug={projectSlug}
      schema={schema}
      stored={shownValues}
      values={section.values}
      onValuesChange={section.setValues}
      idPrefix="custom-field"
      ownsForm={!hasSummary}
    />
  );

  if (!hasSummary) {
    return children({
      sheet,
      summary: (
        <div className="border-t pt-2">
          {kindRow}
          {kindAlert}
          {!section.editing && addFieldButton}
        </div>
      ),
    });
  }

  const list = (
    <FieldList
      projectSlug={projectSlug}
      schema={schema}
      stored={shownValues}
      editing={section.editing}
      values={section.values}
      onValuesChange={section.setValues}
      emptyText="No values yet."
      idPrefix="custom-field"
    />
  );

  return children({
    sheet,
    summary: (
      <div className="border-t">
        <div className="flex min-h-10 items-center justify-between gap-3 pl-4 pr-2 pt-1">
          <p className="eyebrow text-muted-foreground">Custom fields</p>
          <SectionEditButton section={section} label="custom fields" />
        </div>
        {kindRow}
        {kindAlert}
        {section.editing ? (
          <SectionForm section={section} footerClassName="-mt-1 px-4 pb-4">
            {list}
          </SectionForm>
        ) : (
          <>
            {list}
            {addFieldButton}
          </>
        )}
      </div>
    ),
  });
}
