"use client";

import { useEffect, useRef, useState } from "react";
import type { CalculatedValues, FieldDefinition } from "@loreum/types";
import { Pencil } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { FieldList } from "@/components/fields/field-list";
import {
  changedFieldValues,
  fieldsPlacedIn,
  groupFieldsBySection,
  isEmptyFieldValue,
  type FieldValues,
} from "@/lib/field-values";
import { useFieldWords } from "@/lib/live/field-words";
import { useWorldReadOnly } from "@/lib/project-context";
import { WorkspaceSection } from "./section";
import {
  SectionEditButton,
  SectionFormFooter,
  useSectionEdit,
} from "./section-edit";
import { SmoothHeight } from "./smooth-height";

/**
 * The sheet fields of a record, in the main column of its page. Each of the
 * sheet's sections has its own Edit button and opens alone, and its Save
 * sends only that section's changed values. Calculated values update as
 * the author types. Once any sheet field has a value, every sheet field
 * shows, empty ones as a dash. A blank sheet shows as one line with a
 * button that opens the sheet's first section, so records that never get a
 * sheet, such as minor characters, take no room. With `showBlank` it shows
 * every field instead, for records that are mostly their sheet, such as
 * spells. Read-only viewers see nothing for a blank sheet. Nothing renders when the schema has no sheet fields.
 */
export function SheetSection({
  title,
  projectSlug,
  schema,
  stored,
  calculated,
  draftKey,
  onSave,
  idPrefix,
  showBlank = false,
}: {
  title: string;
  projectSlug: string;
  /** The fields that apply to the record, of both placements. */
  schema: FieldDefinition[];
  stored: FieldValues;
  /** The record's calculated values from its last read. */
  calculated?: CalculatedValues;
  /** From sectionDraftKey; each section's draft is kept under it. */
  draftKey: string;
  /** Receives one section's changed values, emptied ones as null. */
  onSave: (changes: FieldValues) => Promise<void>;
  idPrefix: string;
  showBlank?: boolean;
}) {
  const readOnly = useWorldReadOnly();
  const [filling, setFilling] = useState(false);
  const sheetFields = fieldsPlacedIn(schema, "sheet");
  if (sheetFields.length === 0) return null;

  const storedFields = sheetFields.filter((f) => f.type !== "calculated");
  const blank =
    storedFields.length > 0 &&
    storedFields.every((f) => isEmptyFieldValue(stored[f.key]));
  if (blank && readOnly) return null;
  if (blank && !filling && !showBlank) {
    return (
      <section aria-label={title} className="border-t pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-2 text-sm">
          <span className="text-muted-foreground">No sheet yet</span>
          <Button size="sm" variant="outline" onClick={() => setFilling(true)}>
            <Pencil />
            Fill in the sheet
          </Button>
        </div>
      </section>
    );
  }

  const groups = groupFieldsBySection(sheetFields);
  return (
    <WorkspaceSection title={title}>
      <div className="space-y-6">
        {groups.map((group, index) => (
          <SheetSectionPart
            key={group.name ?? ""}
            name={group.name}
            sheetTitle={title}
            fields={group.fields}
            projectSlug={projectSlug}
            schema={schema}
            stored={stored}
            calculated={calculated}
            draftKey={`${draftKey}/${group.name ?? ""}`}
            onSave={onSave}
            idPrefix={idPrefix}
            // The blank sheet's button opens the first section.
            openOnMount={filling && blank && index === 0}
          />
        ))}
      </div>
    </WorkspaceSection>
  );
}

function SheetSectionPart({
  name,
  sheetTitle,
  fields,
  projectSlug,
  schema,
  stored,
  calculated,
  draftKey,
  onSave,
  idPrefix,
  openOnMount,
}: {
  name: string | null;
  sheetTitle: string;
  fields: FieldDefinition[];
  projectSlug: string;
  schema: FieldDefinition[];
  stored: FieldValues;
  calculated?: CalculatedValues;
  draftKey: string;
  onSave: (changes: FieldValues) => Promise<void>;
  idPrefix: string;
  openOnMount: boolean;
}) {
  // Calculated fields store nothing, so the form holds the others only.
  const keys = fields.filter((f) => f.type !== "calculated").map((f) => f.key);
  const initial: FieldValues = Object.fromEntries(
    keys.map((key) => [key, stored[key] ?? null]),
  );
  const fieldWords = useFieldWords(projectSlug, fields);
  const section = useSectionEdit<FieldValues>({
    draftKey,
    initial,
    meanwhile: fieldWords.words,
    onSave: async (edited) => {
      const changes = changedFieldValues(keys, stored, edited);
      if (Object.keys(changes).length > 0) await onSave(changes);
    },
  });
  fieldWords.showing(section.conflicts);

  const opened = useRef(false);
  const { open } = section;
  useEffect(() => {
    if (openOnMount && !opened.current) {
      opened.current = true;
      open();
    }
  }, [openOnMount, open]);

  const label = (name ?? sheetTitle).toLowerCase();
  return (
    <div>
      <div className="mb-2 flex min-h-8 items-center justify-between gap-3">
        {name ? (
          <h3 className="eyebrow text-muted-foreground">{name}</h3>
        ) : (
          <span />
        )}
        <SectionEditButton section={section} label={label} />
      </div>
      <SmoothHeight view={section.editing}>
        {section.editing ? (
          <div {...section.formProps}>
            <FieldList
              projectSlug={projectSlug}
              schema={schema}
              stored={stored}
              calculated={calculated}
              editing
              values={section.values}
              onValuesChange={section.setValues}
              idPrefix={idPrefix}
              placement="sheet"
              section={name}
            />
            <SectionFormFooter section={section} />
          </div>
        ) : (
          <FieldList
            projectSlug={projectSlug}
            schema={schema}
            stored={stored}
            calculated={calculated}
            editing={false}
            values={stored}
            onValuesChange={() => {}}
            idPrefix={idPrefix}
            placement="sheet"
            section={name}
          />
        )}
      </SmoothHeight>
    </div>
  );
}
