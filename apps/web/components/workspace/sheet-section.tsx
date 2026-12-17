"use client";

import type { FieldDefinition } from "@loreum/types";
import { Pencil } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { FieldList } from "@/components/fields/field-list";
import {
  fieldsPlacedIn,
  isEmptyFieldValue,
  type FieldValues,
} from "@/lib/field-values";
import { useWorldReadOnly } from "@/lib/project-context";
import { WorkspaceSection } from "./section";
import {
  SectionEditButton,
  SectionFormFooter,
  type SectionEdit,
} from "./section-edit";

/**
 * The sheet fields of a record, in the main column of its page. It shares
 * its edit state with the record's summary fields in the rail, so opening
 * either opens both and one save stores every field. Every sheet field
 * shows, empty ones as a dash, so a new record's sheet is visible before
 * anything is filled in. Nothing renders when the schema has no sheet
 * fields.
 */
export function SheetSection<T>({
  title,
  section,
  projectSlug,
  schema,
  stored,
  values,
  onValuesChange,
  idPrefix,
  ownsForm,
}: {
  title: string;
  /** The edit state shared with the summary fields. */
  section: SectionEdit<T>;
  projectSlug: string;
  /** The fields that apply to the record, of both placements. */
  schema: FieldDefinition[];
  stored: FieldValues;
  /** The form's field values while editing. */
  values: FieldValues;
  onValuesChange: (values: FieldValues) => void;
  idPrefix: string;
  /**
   * True when the rail shows no form for this section, so the sheet takes
   * the focus on opening and closes on Escape.
   */
  ownsForm: boolean;
}) {
  const readOnly = useWorldReadOnly();
  const sheetFields = fieldsPlacedIn(schema, "sheet");
  if (sheetFields.length === 0) return null;

  const list = (
    <FieldList
      projectSlug={projectSlug}
      schema={schema}
      stored={stored}
      editing={section.editing}
      values={values}
      onValuesChange={onValuesChange}
      idPrefix={idPrefix}
      placement="sheet"
    />
  );
  const blank = sheetFields.every((f) => isEmptyFieldValue(stored[f.key]));

  return (
    <WorkspaceSection
      title={title}
      action={
        <SectionEditButton section={section} label={title.toLowerCase()} />
      }
    >
      {section.editing ? (
        <div
          {...(ownsForm
            ? section.formProps
            : { onKeyDownCapture: section.formProps.onKeyDownCapture })}
        >
          {list}
          <SectionFormFooter section={section} />
        </div>
      ) : (
        <>
          {blank && !readOnly && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-3 text-sm">
              <span className="text-muted-foreground">
                Nothing on this sheet is filled in yet.
              </span>
              <Button size="sm" variant="outline" onClick={section.open}>
                <Pencil />
                Fill in the sheet
              </Button>
            </div>
          )}
          {list}
        </>
      )}
    </WorkspaceSection>
  );
}
