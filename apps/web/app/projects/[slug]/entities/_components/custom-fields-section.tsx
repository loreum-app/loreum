"use client";

import { useEffect, useState } from "react";
import type { CalculatedValues, FieldDefinition } from "@loreum/types";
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
import { useCanAuthor } from "@/lib/project-context";
import { entityTypeRoute } from "@/lib/sheet-designer";
import { useFieldWords } from "@/lib/live/field-words";
import { SmoothHeight } from "@/components/workspace/smooth-height";

interface CustomFieldsSectionProps {
  projectSlug: string;
  entityType: "CHARACTER" | "LOCATION" | "ORGANIZATION";
  /** The values as stored. */
  customFields: FieldValues;
  /** The record's calculated values from its last read. */
  calculated?: CalculatedValues;
  /** The entity's kind; only fields without a kind or of this kind show. */
  kind: string | null;
  /** Saves a new kind (null for none). */
  onKindChange: (kind: string | null) => Promise<void>;
  /** From sectionDraftKey; the sheet's sections keep their drafts under it. */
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
  /** The type's fields; null until they have loaded. */
  schema: FieldDefinition[] | null;
}

/**
 * The project's custom fields for a built-in entity type, loaded from its
 * schema and shown grouped by section. Summary fields form their own section
 * of the rail, which ends with a button that opens the type's designer, so
 * the first custom field can be created from any record. Sheet fields form a
 * sheet in the main column, whose sections are edited one at a time. The
 * page receives both parts through `children` to place them.
 */
export function CustomFieldsSection({
  projectSlug,
  entityType,
  customFields,
  calculated,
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
  // Only authors change a record's kind, even on a character its player may
  // otherwise edit; the API refuses it from anyone else.
  const canChangeKind = useCanAuthor();
  const fieldWords = useFieldWords(projectSlug, schema ?? []);
  const section = useSectionEdit<FieldValues>({
    draftKey,
    initial: customFields,
    meanwhile: fieldWords.words,
    onSave: async (edited) => {
      // The sheet's sections save their own fields.
      const changes = changedFieldValues(
        fieldsPlacedIn(schema ?? [], "summary").map((f) => f.key),
        customFields,
        edited,
      );
      if (Object.keys(changes).length > 0) await onSave(changes);
    },
  });
  fieldWords.showing(section.conflicts);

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
      schema: null,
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

  if (!schema) {
    return children({ summary: null, sheet: null, schema: null });
  }

  // Where the kind can't change, it shows as text.
  const kindRow = !canChangeKind ? (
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
      typeSlug={entityTypeRoute(entityType)}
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
      projectSlug={projectSlug}
      schema={schema}
      stored={shownValues}
      calculated={calculated}
      draftKey={`${draftKey}/sheet`}
      onSave={onSave}
      idPrefix="custom-field"
    />
  );

  if (!hasSummary) {
    return children({
      schema: fullSchema,
      sheet,
      summary: (
        <div className="border-t pt-2">
          {kindRow}
          {kindAlert}
          {addFieldButton}
        </div>
      ),
    });
  }

  const list = (
    <FieldList
      projectSlug={projectSlug}
      schema={schema}
      stored={shownValues}
      calculated={calculated}
      editing={section.editing}
      values={section.values}
      onValuesChange={section.setValues}
      emptyText="No values yet."
      idPrefix="custom-field"
    />
  );

  return children({
    schema: fullSchema,
    sheet,
    summary: (
      <div className="border-t">
        <div className="flex min-h-10 items-center justify-between gap-3 pl-4 pr-2 pt-1">
          <p className="eyebrow text-muted-foreground">Custom fields</p>
          <SectionEditButton section={section} label="custom fields" />
        </div>
        {kindRow}
        {kindAlert}
        <SmoothHeight view={section.editing}>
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
        </SmoothHeight>
      </div>
    ),
  });
}
