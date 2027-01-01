"use client";

import type {
  CalculatedValues,
  FieldDefinition,
  ItemType,
} from "@loreum/types";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { AddFieldButton } from "@/components/fields/add-field-button";
import { FieldList } from "@/components/fields/field-list";
import { SignalPanel } from "@/components/signal-panel";
import { SheetSection } from "@/components/workspace/sheet-section";
import {
  SectionEditButton,
  SectionForm,
  useSectionEdit,
} from "@/components/workspace/section-edit";
import {
  changedFieldValues,
  fieldsPlacedIn,
  type FieldValues,
} from "@/lib/field-values";
import { useFieldWords } from "@/lib/live/field-words";
import { SmoothHeight } from "@/components/workspace/smooth-height";

/** Select needs a non-empty value, so "untyped" stands in for a null type. */
const UNTYPED_VALUE = "__untyped__";

type TypeOption = Pick<ItemType, "id" | "name" | "slug" | "fieldSchema">;

interface DetailsValues {
  itemTypeId: string;
  fields: FieldValues;
}

function onlySheetFields(schema: FieldDefinition[]): boolean {
  return schema.length > 0 && fieldsPlacedIn(schema, "summary").length === 0;
}

/** The part of an item update this panel sends. */
export interface ItemDetailsChange {
  itemTypeId?: string | null;
  fields?: FieldValues;
}

/**
 * An item's custom type and that type's summary fields, edited as one
 * section because the type decides which fields there are. Moving an item to
 * another type and filling in its summary fields is one save. The type and
 * summary fields form a panel of the rail, and the stored type's sheet
 * fields a sheet in the main column, whose sections are edited one at a
 * time; the page receives both through `children` to place them.
 */
export function ItemDetailsPanel({
  projectSlug,
  itemTypes,
  itemType,
  storedFields,
  calculated,
  draftKey,
  onSave,
  children,
}: {
  projectSlug: string;
  itemTypes: TypeOption[];
  /** The item's current type, or null when it has none. */
  itemType: TypeOption | null;
  storedFields: FieldValues;
  /** The item's calculated values from its last read. */
  calculated?: CalculatedValues;
  /** From sectionDraftKey; the sheet's sections keep their drafts under it. */
  draftKey: string;
  /** Receives the type when it changed and only the changed field values. */
  onSave: (change: ItemDetailsChange) => Promise<void>;
  /**
   * Lays out the page with the two parts: `panel` for the rail and `sheet`
   * for the main column, null when the type has no sheet fields.
   */
  children: (parts: {
    panel: React.ReactNode;
    sheet: React.ReactNode;
  }) => React.ReactNode;
}) {
  const storedTypeId = itemType?.id ?? UNTYPED_VALUE;
  const schemaOf = (typeId: string): FieldDefinition[] =>
    typeId === UNTYPED_VALUE
      ? []
      : (itemTypes.find((t) => t.id === typeId)?.fieldSchema ??
        (itemType?.id === typeId ? itemType.fieldSchema : []));

  const typeName = (typeId: string) =>
    itemTypes.find((type) => type.id === typeId)?.name ?? "No type";
  const fieldWords = useFieldWords(projectSlug, schemaOf(storedTypeId));
  const section = useSectionEdit<DetailsValues>({
    draftKey,
    meanwhile: {
      ...fieldWords.words,
      label: (path, value) =>
        path[0] === "itemTypeId" ? "Type" : fieldWords.words.label(path, value),
      show: (path, value) =>
        path[0] === "itemTypeId"
          ? typeName(value as string)
          : fieldWords.words.show?.(path, value),
    },
    // The form starts from the stored values; inputs read legacy strings as
    // their type, and only fields the user changes are sent.
    initial: { itemTypeId: storedTypeId, fields: storedFields },
    onSave: async (edited) => {
      const change: ItemDetailsChange = {};
      if (edited.itemTypeId !== storedTypeId) {
        change.itemTypeId =
          edited.itemTypeId === UNTYPED_VALUE ? null : edited.itemTypeId;
      }
      // The sheet's sections save their own fields.
      const fields = changedFieldValues(
        fieldsPlacedIn(schemaOf(edited.itemTypeId), "summary").map(
          (f) => f.key,
        ),
        storedFields,
        edited.fields,
      );
      if (Object.keys(fields).length > 0) change.fields = fields;
      if (Object.keys(change).length > 0) await onSave(change);
    },
  });
  fieldWords.showing(section.conflicts);

  const editTypeId = section.values.itemTypeId;
  const setFields = (fields: FieldValues) =>
    section.setValues((current) => ({ ...current, fields }));

  const sheet = (
    <SheetSection
      title="Sheet"
      projectSlug={projectSlug}
      schema={itemType?.fieldSchema ?? []}
      stored={storedFields}
      calculated={calculated}
      draftKey={`${draftKey}/sheet`}
      onSave={(fields) => onSave({ fields })}
      idPrefix="item-field"
      showBlank
    />
  );

  const panel = (
    <SignalPanel
      label="Details"
      action={<SectionEditButton section={section} label="details" />}
    >
      <SmoothHeight view={section.editing}>
        {section.editing ? (
          <SectionForm section={section} footerClassName="-mt-1 px-4 pb-4">
            <div className="space-y-1 border-b p-4">
              <Label htmlFor="item-type">Type</Label>
              <Select
                value={editTypeId}
                onValueChange={(v) =>
                  v &&
                  section.setValues((current) => ({
                    ...current,
                    itemTypeId: v,
                  }))
                }
              >
                <SelectTrigger id="item-type" className="w-full">
                  <SelectValue>{typeName(editTypeId)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNTYPED_VALUE}>No type</SelectItem>
                  {itemTypes.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <FieldList
              projectSlug={projectSlug}
              schema={schemaOf(editTypeId)}
              stored={storedFields}
              calculated={calculated}
              editing
              values={section.values.fields}
              onValuesChange={setFields}
              idPrefix="item-field"
            />
          </SectionForm>
        ) : (
          <FieldList
            projectSlug={projectSlug}
            schema={itemType?.fieldSchema ?? []}
            stored={storedFields}
            calculated={calculated}
            editing={false}
            values={storedFields}
            onValuesChange={() => {}}
            // A type whose fields are all on the sheet has nothing to say here.
            emptyText={
              onlySheetFields(itemType?.fieldSchema ?? [])
                ? undefined
                : "No details yet."
            }
            idPrefix="item-field"
          />
        )}
        {!section.editing && itemType && (
          <AddFieldButton projectSlug={projectSlug} typeSlug={itemType.slug} />
        )}
      </SmoothHeight>
    </SignalPanel>
  );

  return children({ panel, sheet });
}
