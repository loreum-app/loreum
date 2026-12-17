"use client";

import Link from "next/link";
import type { FieldDefinition, FieldPlacement } from "@loreum/types";
import {
  fieldsPlacedIn,
  formatFieldValue,
  groupFieldsBySection,
  httpUrl,
  isBlockField,
  isEmptyFieldValue,
  readFieldValue,
  retiredFieldKeys,
  sheetCellKind,
  type FieldValues,
} from "@/lib/field-values";
import { cn } from "@/lib/utils";
import { FieldInput } from "./field-input";
import { FieldSheet } from "./field-sheet";
import { useEntityOptions, type EntityOption } from "./use-entity-options";
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { useCustomTypes } from "@/lib/custom-types-context";

const rowClass = "flex items-baseline justify-between gap-4 px-4 py-2.5";
// Long text reads as a paragraph under its label, with its line breaks kept.
const blockRowClass = "px-4 py-2.5";
const headingClass = "eyebrow border-t px-4 pb-1 pt-3 text-muted-foreground";

/** One stored value as a person reads it. */
export function FieldValue({
  field,
  value,
  entities,
}: {
  field: FieldDefinition;
  value: unknown;
  entities?: EntityOption[] | null;
}) {
  if (field.type === "entity_ref" && typeof value === "string") {
    const entity = entities?.find((e) => e.id === value);
    if (entity) {
      return (
        <Link
          href={entity.href}
          className="underline decoration-signal/60 underline-offset-2 hover:text-foreground"
        >
          {entity.name}
        </Link>
      );
    }
    // Still loading, or a legacy name typed before references were ids.
    return <>{entities ? value : "..."}</>;
  }
  const { value: read, legacy } = readFieldValue(field, value);
  const href = field.type === "url" && !legacy ? httpUrl(read) : null;
  if (href) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="break-all underline underline-offset-2 hover:text-foreground"
      >
        {href.replace(/^https?:\/\//, "")}
      </a>
    );
  }
  return <>{formatFieldValue(field, value)}</>;
}

/**
 * Custom field values grouped into the schema's sections, or typed inputs
 * while editing. It shows the schema's fields of one placement. The summary
 * reads as label/value rows (long text as a block under its label) with only
 * filled fields, and keeps values whose field has left the schema visible
 * under their key. The sheet reads as a FieldSheet with every field, empty
 * ones as a dash, and its inputs fill the width of the main column.
 */
export function FieldList({
  projectSlug,
  schema,
  stored,
  editing,
  values,
  onValuesChange,
  title,
  emptyText,
  idPrefix = "field",
  placement = "summary",
}: {
  projectSlug: string;
  /** The whole schema; only the fields of `placement` are shown. */
  schema: FieldDefinition[];
  /** Values as saved, shown when not editing. */
  stored: FieldValues;
  editing: boolean;
  /** The form's values while editing. */
  values: FieldValues;
  onValuesChange: (values: FieldValues) => void;
  /** Heading above unsectioned fields; sections carry their own names. */
  title?: string;
  /** Summary only: shown when nothing is filled in; nothing renders when omitted. */
  emptyText?: string;
  idPrefix?: string;
  placement?: FieldPlacement;
}) {
  const shown = fieldsPlacedIn(schema, placement);
  const sheet = placement === "sheet";
  const {
    entities,
    error: entitiesError,
    add: addEntity,
  } = useEntityOptions(projectSlug, shown);
  const { openCreate, dialog: createDialog } = usePickerCreate(projectSlug);

  // The create row of a reference picker makes an entity of the field's
  // target type (or lets the user choose one) and selects it.
  const createReferenced = (field: FieldDefinition, name: string) => {
    const target = field.entityTypeId;
    const builtIn =
      target === "CHARACTER" ||
      target === "LOCATION" ||
      target === "ORGANIZATION";
    const customTarget = !!target && !builtIn && customTypeIds.has(target);
    openCreate({
      kind: "entity",
      entityType: builtIn ? target : customTarget ? "ITEM" : undefined,
      itemTypeId: customTarget ? target : undefined,
      name,
      onCreated: (entity) => {
        addEntity(entity);
        onValuesChange({ ...values, [field.key]: entity.id });
      },
    });
  };
  const { types } = useCustomTypes();
  const customTypeIds = new Set((types ?? []).map((t) => t.id));
  const groups = groupFieldsBySection(shown);
  // Retired values are listed once, with the summary.
  const retired = sheet ? [] : retiredFieldKeys(schema, stored);

  const heading = (name: string | null) =>
    name ? (
      <p className={headingClass}>{name}</p>
    ) : (
      title && <p className={headingClass}>{title}</p>
    );

  const retiredRows = retired.length > 0 && (
    <div>
      <p className={headingClass}>No longer in the schema</p>
      <dl className="divide-y text-sm">
        {retired.map((key) => (
          <div key={key} className={rowClass}>
            <dt className="font-mono text-xs text-muted-foreground">{key}</dt>
            <dd className="text-right font-medium">
              {formatFieldValue(undefined, stored[key])}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );

  if (editing) {
    if (shown.length === 0 && !retiredRows) return null;
    return (
      <div className={sheet ? "@container" : undefined}>
        {entitiesError && (
          <p
            role="alert"
            className={cn(
              "pt-3 text-sm text-destructive",
              sheet ? undefined : "px-4",
            )}
          >
            {entitiesError}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.name ?? ""}>
            {sheet
              ? group.name && (
                  <h3 className="eyebrow pt-2 text-muted-foreground">
                    {group.name}
                  </h3>
                )
              : heading(group.name)}
            <div
              className={
                sheet
                  ? "grid gap-3 pb-4 pt-2 @lg:grid-cols-2 @3xl:grid-cols-3"
                  : "space-y-3 p-4 pt-2"
              }
            >
              {group.fields.map((field) => (
                <div
                  key={field.key}
                  className={cn(
                    "min-w-0",
                    sheet &&
                      (sheetCellKind(field) === "block" ||
                        sheetCellKind(field) === "wide") &&
                      "col-span-full",
                  )}
                >
                  <FieldInput
                    field={field}
                    value={values[field.key]}
                    entities={entities}
                    onCreateEntity={createReferenced}
                    idPrefix={idPrefix}
                    onChange={(v) =>
                      onValuesChange({ ...values, [field.key]: v })
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        ))}
        {retiredRows}
        {createDialog}
      </div>
    );
  }

  if (sheet) {
    if (shown.length === 0) return null;
    return (
      <>
        {entitiesError && (
          <p role="alert" className="pb-3 text-sm text-destructive">
            {entitiesError}
          </p>
        )}
        <FieldSheet
          schema={shown}
          values={stored}
          renderValue={(field) =>
            isEmptyFieldValue(stored[field.key]) ? null : (
              <FieldValue
                field={field}
                value={stored[field.key]}
                entities={entities}
              />
            )
          }
        />
      </>
    );
  }

  const filled = groups
    .map((group) => ({
      ...group,
      fields: group.fields.filter((f) => !isEmptyFieldValue(stored[f.key])),
    }))
    .filter((group) => group.fields.length > 0);

  if (filled.length === 0 && !retiredRows) {
    return emptyText ? (
      <p className="p-4 text-sm text-muted-foreground">{emptyText}</p>
    ) : null;
  }

  return (
    <div>
      {filled.map((group) => (
        <div key={group.name ?? ""}>
          {heading(group.name)}
          <dl className="divide-y text-sm">
            {group.fields.map((field) =>
              isBlockField(field) ? (
                <div key={field.key} className={blockRowClass}>
                  <dt className="text-muted-foreground">{field.label}</dt>
                  <dd className="mt-1 whitespace-pre-line break-words">
                    <FieldValue
                      field={field}
                      value={stored[field.key]}
                      entities={entities}
                    />
                  </dd>
                </div>
              ) : (
                <div key={field.key} className={rowClass}>
                  <dt className="text-muted-foreground">{field.label}</dt>
                  <dd className="min-w-0 text-right font-medium tabular-nums">
                    <FieldValue
                      field={field}
                      value={stored[field.key]}
                      entities={entities}
                    />
                  </dd>
                </div>
              ),
            )}
          </dl>
        </div>
      ))}
      {retiredRows}
    </div>
  );
}
