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

const SHEET_PART = "sheet";

/**
 * The sheet fields of a record, in the main column of its page. It shares
 * its edit state with the record's summary fields in the rail, so opening
 * either opens both and one save stores every field. Once any sheet field
 * has a value, every sheet field shows, empty ones as a dash. A blank sheet
 * shows as one line with a button that opens the form with every field, so
 * records that never get a sheet, such as minor characters, take no room;
 * read-only viewers see nothing for it. Nothing renders when the schema has
 * no sheet fields.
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
   * True when the rail shows no form for this section, so the sheet is the
   * form; otherwise the sheet is a second part of the rail's form.
   */
  ownsForm: boolean;
}) {
  const readOnly = useWorldReadOnly();
  // Opening from the sheet puts focus in the sheet, even when the rail
  // shows the rest of the form.
  const openSheet = () => section.open(ownsForm ? undefined : SHEET_PART);
  const sheetFields = fieldsPlacedIn(schema, "sheet");
  if (sheetFields.length === 0) return null;

  const blank = sheetFields.every((f) => isEmptyFieldValue(stored[f.key]));
  if (blank && !section.editing) {
    if (readOnly) return null;
    return (
      <section aria-label={title} className="border-t pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-2 text-sm">
          <span className="text-muted-foreground">No sheet yet</span>
          <Button size="sm" variant="outline" onClick={openSheet}>
            <Pencil />
            Fill in the sheet
          </Button>
        </div>
      </section>
    );
  }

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

  return (
    <WorkspaceSection
      title={title}
      action={
        <SectionEditButton
          section={{ ...section, open: openSheet }}
          label={title.toLowerCase()}
        />
      }
    >
      {section.editing ? (
        <div
          {...(ownsForm
            ? section.formProps
            : section.formPartProps(SHEET_PART))}
        >
          {list}
          <SectionFormFooter section={section} />
        </div>
      ) : (
        list
      )}
    </WorkspaceSection>
  );
}
