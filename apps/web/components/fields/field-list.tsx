"use client";

import Link from "next/link";
import type { FieldDefinition } from "@loreum/types";
import {
  formatFieldValue,
  groupFieldsBySection,
  httpUrl,
  isEmptyFieldValue,
  readFieldValue,
  retiredFieldKeys,
  statFraction,
  type FieldValues,
} from "@/lib/field-values";
import { FieldInput } from "./field-input";
import { useEntityOptions, type EntityOption } from "./use-entity-options";
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { useCustomTypes } from "@/lib/custom-types-context";

const rowClass = "flex items-baseline justify-between gap-4 px-4 py-2.5";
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

/** A thin bar showing where a number sits in its field's range. */
function StatBar({ fraction, label }: { fraction: number; label: string }) {
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(fraction * 100)}
      className="mt-1.5 ml-auto h-1 w-24 overflow-hidden rounded-full bg-muted"
    >
      <div
        className="h-full rounded-full bg-signal"
        style={{ width: `${fraction * 100}%` }}
      />
    </div>
  );
}

/**
 * Custom field values grouped into the schema's sections: label/value rows to
 * read (numbers with a range get a stat bar), or typed inputs while editing.
 * Values whose field has left the schema stay visible under their key.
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
}: {
  projectSlug: string;
  schema: FieldDefinition[];
  /** Values as saved, shown when not editing. */
  stored: FieldValues;
  editing: boolean;
  /** The form's values while editing. */
  values: FieldValues;
  onValuesChange: (values: FieldValues) => void;
  /** Heading above unsectioned fields; sections carry their own names. */
  title?: string;
  /** Shown when nothing is filled in; nothing renders when omitted. */
  emptyText?: string;
  idPrefix?: string;
}) {
  const {
    entities,
    error: entitiesError,
    add: addEntity,
  } = useEntityOptions(projectSlug, schema);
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
  const groups = groupFieldsBySection(schema);
  const retired = retiredFieldKeys(schema, stored);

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
    if (schema.length === 0 && !retiredRows) return null;
    return (
      <div>
        {entitiesError && (
          <p role="alert" className="px-4 pt-3 text-sm text-destructive">
            {entitiesError}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.name ?? ""}>
            {heading(group.name)}
            <div className="space-y-3 p-4 pt-2">
              {group.fields.map((field) => (
                <FieldInput
                  key={field.key}
                  field={field}
                  value={values[field.key]}
                  entities={entities}
                  onCreateEntity={createReferenced}
                  idPrefix={idPrefix}
                  onChange={(v) =>
                    onValuesChange({ ...values, [field.key]: v })
                  }
                />
              ))}
            </div>
          </div>
        ))}
        {retiredRows}
        {createDialog}
      </div>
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
            {group.fields.map((field) => {
              const fraction = statFraction(field, stored[field.key]);
              return (
                <div key={field.key} className={rowClass}>
                  <dt className="text-muted-foreground">{field.label}</dt>
                  <dd className="min-w-0 text-right font-medium tabular-nums">
                    <FieldValue
                      field={field}
                      value={stored[field.key]}
                      entities={entities}
                    />
                    {fraction !== null && (
                      <StatBar
                        fraction={fraction}
                        label={`${field.label}: ${formatFieldValue(field, stored[field.key])}, on a scale of ${field.min} to ${field.max}`}
                      />
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
      ))}
      {retiredRows}
    </div>
  );
}
