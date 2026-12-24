"use client";

import Link from "next/link";
import {
  QUEST_REF_TARGET,
  type CalculatedValues,
  type FieldDefinition,
  type FieldPlacement,
} from "@loreum/types";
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
  sheetSections,
  type FieldValues,
} from "@/lib/field-values";
import { calculatedField, liveCalculated } from "@/lib/sheet";
import { cn } from "@/lib/utils";
import { FieldInput } from "./field-input";
import {
  CalculatedText,
  FieldSheetSection,
  PoolValue,
  type SheetRendering,
} from "./field-sheet";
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
  calculated,
}: {
  field: FieldDefinition;
  value: unknown;
  entities?: EntityOption[] | null;
  /** For a pool whose maximum is calculated. */
  calculated?: CalculatedValues;
}) {
  if (field.type === "pool") {
    return <PoolValue field={field} raw={value} calculated={calculated} />;
  }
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
    if (entities && field.entityTypeId === QUEST_REF_TARGET) {
      return <span className="text-muted-foreground">Deleted record</span>;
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
 * under their key. The sheet shows one section (`section`) laid out as the
 * sheet lays it out, with every field, empty ones as a dash, and its inputs
 * fill the width of the main column. Calculated values come from the last
 * read, and update as the form's values change while editing.
 */
export function FieldList({
  projectSlug,
  schema,
  stored,
  calculated,
  editing,
  values,
  onValuesChange,
  title,
  emptyText,
  idPrefix = "field",
  placement = "summary",
  section,
}: {
  projectSlug: string;
  /** The whole schema; only the fields of `placement` are shown. */
  schema: FieldDefinition[];
  /** Values as saved, shown when not editing. */
  stored: FieldValues;
  /** Calculated values from the last read of the record. */
  calculated?: CalculatedValues;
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
  /**
   * Sheet only: the section to show, null for fields in no section. Its
   * heading is the caller's.
   */
  section?: string | null;
}) {
  const sheet = placement === "sheet";
  const shown = fieldsPlacedIn(schema, placement).filter(
    (f) => !sheet || (f.section?.trim() || null) === (section ?? null),
  );
  const {
    entities,
    error: entitiesError,
    add: addEntity,
  } = useEntityOptions(projectSlug, shown);
  const { openCreate, dialog: createDialog } = usePickerCreate(projectSlug);
  const { types } = useCustomTypes();
  const customTypeIds = new Set((types ?? []).map((t) => t.id));

  // The create row of a reference picker makes an entity of the target type
  // (or lets the user choose one) and selects it.
  const createLinked = (
    target: string | undefined,
    name: string,
    select: (id: string) => void,
  ) => {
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
        select(entity.id);
      },
    });
  };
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

  const entitiesAlert = entitiesError && (
    <p
      role="alert"
      className={cn(
        "pb-3 pt-3 text-sm text-destructive",
        sheet ? undefined : "px-4",
      )}
    >
      {entitiesError}
    </p>
  );

  if (editing) {
    if (shown.length === 0 && !retiredRows) return null;
    // Formulas read every field of the record, so the form's values are
    // laid over the stored ones.
    const live = liveCalculated(schema, { ...stored, ...values }, calculated);
    return (
      <div className={sheet ? "@container" : undefined}>
        {entitiesAlert}
        {groups.map((group) => (
          <div key={group.name ?? ""}>
            {!sheet && heading(group.name)}
            <div
              className={
                sheet
                  ? "grid gap-3 pb-2 @lg:grid-cols-2 @3xl:grid-cols-3"
                  : "space-y-3 p-4 pt-2"
              }
            >
              {group.fields.map((field) => (
                <div
                  key={field.key}
                  className={cn(
                    "min-w-0",
                    sheet &&
                      ["block", "wide", "table"].includes(
                        sheetCellKind(field),
                      ) &&
                      "col-span-full",
                  )}
                >
                  <FieldInput
                    field={field}
                    value={values[field.key]}
                    entities={entities}
                    onCreateEntity={(f, name) =>
                      createLinked(f.entityTypeId, name, (id) =>
                        onValuesChange({ ...values, [f.key]: id }),
                      )
                    }
                    onCreateLinked={createLinked}
                    calculated={live}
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
    const [layout] = sheetSections(shown);
    if (!layout) return null;
    const rendering: SheetRendering = {
      values: stored,
      calculated,
      showErrors: true,
      renderValue: (field) =>
        isEmptyFieldValue(stored[field.key]) ? null : (
          <FieldValue
            field={field}
            value={stored[field.key]}
            entities={entities}
            calculated={calculated}
          />
        ),
      renderLink: (id) => {
        if (!entities) return "...";
        const entity = entities.find((e) => e.id === id);
        return entity ? (
          <Link
            href={entity.href}
            className="underline decoration-signal/60 underline-offset-2 hover:text-foreground"
          >
            {entity.name}
          </Link>
        ) : (
          <span className="text-muted-foreground">Deleted record</span>
        );
      },
    };
    return (
      <div className="@container">
        {entitiesAlert}
        <FieldSheetSection section={layout} rendering={rendering} />
      </div>
    );
  }

  const hasValue = (field: FieldDefinition) =>
    field.type === "calculated"
      ? !!calculatedField(calculated, field.key)?.display ||
        !!calculatedField(calculated, field.key)?.error
      : !isEmptyFieldValue(stored[field.key]);
  const filled = groups
    .map((group) => ({ ...group, fields: group.fields.filter(hasValue) }))
    .filter((group) => group.fields.length > 0);

  if (filled.length === 0 && !retiredRows) {
    return emptyText ? (
      <p className="p-4 text-sm text-muted-foreground">{emptyText}</p>
    ) : null;
  }

  const valueOf = (field: FieldDefinition) =>
    field.type === "calculated" ? (
      <CalculatedText
        value={calculatedField(calculated, field.key)}
        showErrors
      />
    ) : (
      <FieldValue
        field={field}
        value={stored[field.key]}
        entities={entities}
        calculated={calculated}
      />
    );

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
                    {valueOf(field)}
                  </dd>
                </div>
              ) : (
                <div key={field.key} className={rowClass}>
                  <dt className="text-muted-foreground">{field.label}</dt>
                  <dd className="min-w-0 text-right font-medium tabular-nums">
                    {valueOf(field)}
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
