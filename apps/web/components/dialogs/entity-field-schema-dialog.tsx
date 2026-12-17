"use client";

import { useEffect, useRef, useState } from "react";
import type {
  FieldDefinition,
  FieldPlacement,
  FieldType,
  ItemType,
  ItemTypeWithCount,
} from "@loreum/types";
import { useCustomTypes } from "@/lib/custom-types-context";
import { fieldPlacement } from "@/lib/field-values";
import { api, ApiError } from "@/lib/api";
import { SuggestedValuePicker } from "@/components/fields/suggested-value-picker";
import { useDialogUnsavedChanges } from "@/lib/unsaved-changes";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";

const FIELD_TYPES: { value: FieldType; label: string; hint: string }[] = [
  { value: "text", label: "Text", hint: "One line, such as a rank or title" },
  {
    value: "textarea",
    label: "Long text",
    hint: "Paragraphs, such as a history",
  },
  {
    value: "number",
    label: "Number",
    hint: "A stat, with an optional unit and range",
  },
  { value: "boolean", label: "Yes / No", hint: "A checkbox" },
  { value: "select", label: "Select", hint: "One choice from a list" },
  {
    value: "multi_select",
    label: "Multi-select",
    hint: "Any number of choices from a list",
  },
  { value: "date", label: "Date", hint: "A calendar date" },
  { value: "url", label: "URL", hint: "A web address" },
  {
    value: "entity_ref",
    label: "Entity reference",
    hint: "A link to another record in this world",
  },
];

const ANY_ENTITY = "__any__";
const BUILT_IN_TARGETS = [
  { value: "CHARACTER", label: "Characters" },
  { value: "LOCATION", label: "Locations" },
  { value: "ORGANIZATION", label: "Organizations" },
];

// The API's limit on a section name.
const SECTION_MAX_LENGTH = 60;

// Mirrors the API's rule for new keys: lowercase letters, digits, single
// underscores. Saved keys are kept as stored, whatever their format.
const KEY_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

/** Whose schema the dialog edits. */
export type FieldSchemaTarget =
  | { kind: "builtIn"; entityType: "CHARACTER" | "LOCATION" | "ORGANIZATION" }
  | { kind: "customType"; typeSlug: string };

/** A field as edited in the dialog; number options are kept as typed text. */
interface FieldRowState {
  rowId: number;
  /** Already stored: its key is fixed, since entity values are keyed by it. */
  saved: boolean;
  /** For new rows, whether the key was typed rather than derived from the label. */
  keyEdited: boolean;
  key: string;
  label: string;
  type: FieldType;
  /** Choices of a select field, in order, as typed. */
  options: OptionState[];
  required: boolean;
  description: string;
  /** The section the field is grouped under; "" for none. */
  section: string;
  unit: string;
  minText: string;
  maxText: string;
  stepText: string;
  /** Number fields: shown as an ability score with its modifier. */
  abilityModifier: boolean;
  /** Number fields: shown with its sign, as a bonus. Not with abilityModifier. */
  signed: boolean;
  /** A built-in type name or a custom type id; "" for any entity. */
  entityTypeId: string;
  /** The kind the field belongs to; "" for every entity of the type. */
  kind: string;
  /** Where a record's page shows the field. */
  placement: FieldPlacement;
}

/** One choice of a select field; the id keeps its input steady while typing. */
interface OptionState {
  id: number;
  value: string;
}

interface EntityFieldSchemaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  target: FieldSchemaTarget;
  /** Plural name of the type, e.g. "Characters" or "Starships". */
  entityTypeLabel: string;
}

function slugifyKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

/** The options as saved: trimmed, without blanks. */
function optionValues(options: OptionState[]): string[] {
  return options.map((o) => o.value.trim()).filter(Boolean);
}

let nextOptionId = 0;
function newOption(value = ""): OptionState {
  return { id: nextOptionId++, value };
}

function hasOptions(type: string): boolean {
  return type === "select" || type === "multi_select";
}

/** A typed number, null when blank, or undefined when not a number. */
function parseNumber(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

/** What the user can change in the rows, for the unsaved-changes check. */
function editedValues(rows: FieldRowState[]): string {
  return JSON.stringify(
    rows.map((row) => [
      row.key,
      row.label,
      row.type,
      row.options.map((o) => o.value),
      row.required,
      row.description,
      row.section,
      row.unit,
      row.minText,
      row.maxText,
      row.stepText,
      row.abilityModifier,
      row.signed,
      row.entityTypeId,
      row.kind,
      row.placement,
    ]),
  );
}

function toRow(field: FieldDefinition, rowId: number): FieldRowState {
  return {
    rowId,
    saved: true,
    keyEdited: true,
    key: field.key,
    label: field.label,
    type: field.type,
    options: (field.options ?? []).map((value) => newOption(value)),
    required: field.required ?? false,
    description: field.description ?? "",
    section: field.section ?? "",
    unit: field.unit ?? "",
    minText: field.min !== undefined ? String(field.min) : "",
    maxText: field.max !== undefined ? String(field.max) : "",
    stepText: field.step !== undefined ? String(field.step) : "",
    abilityModifier: field.abilityModifier ?? false,
    signed: field.signed ?? false,
    entityTypeId: field.entityTypeId ?? "",
    kind: field.kind ?? "",
    placement: fieldPlacement(field),
  };
}

/**
 * The definition sent to the API. Options that don't apply to the row's type
 * (a unit after switching from number to text, say) are left out.
 */
function toDefinition(row: FieldRowState): FieldDefinition {
  const field: FieldDefinition = {
    key: row.key,
    label: row.label.trim(),
    type: row.type,
  };
  if (hasOptions(row.type)) field.options = optionValues(row.options);
  if (row.required) field.required = true;
  if (row.description.trim()) field.description = row.description.trim();
  if (row.section.trim()) field.section = row.section.trim();
  if (row.type === "number") {
    if (row.unit.trim()) field.unit = row.unit.trim();
    const min = parseNumber(row.minText);
    const max = parseNumber(row.maxText);
    const step = parseNumber(row.stepText);
    if (typeof min === "number") field.min = min;
    if (typeof max === "number") field.max = max;
    if (typeof step === "number") field.step = step;
    if (row.abilityModifier) field.abilityModifier = true;
    if (row.signed) field.signed = true;
  }
  if (row.type === "entity_ref" && row.entityTypeId) {
    field.entityTypeId = row.entityTypeId;
  }
  if (row.kind) field.kind = row.kind;
  // The summary is the default, so only the sheet is stored.
  if (row.placement === "sheet") field.placement = "sheet";
  return field;
}

function validate(rows: FieldRowState[]): string | null {
  for (const r of rows) {
    const name = r.label.trim() || "A field";
    if (!r.label.trim()) return "Every field needs a name.";
    if (!r.saved && !KEY_PATTERN.test(r.key)) {
      return `The key "${r.key}" must be lowercase letters, digits and single underscores, e.g. shield_strength.`;
    }
    if (hasOptions(r.type)) {
      const values = optionValues(r.options);
      if (values.length === 0) return `"${name}" needs at least one option.`;
      const repeated = values.find((v, i) => values.indexOf(v) !== i);
      if (repeated) return `"${name}" has the option "${repeated}" twice.`;
    }
    if (r.type === "number") {
      const min = parseNumber(r.minText);
      const max = parseNumber(r.maxText);
      const step = parseNumber(r.stepText);
      if (min === undefined || max === undefined || step === undefined) {
        return `"${name}" needs numbers for its minimum, maximum, and step.`;
      }
      if (typeof min === "number" && typeof max === "number" && min > max) {
        return `"${name}" has a minimum greater than its maximum.`;
      }
      if (typeof step === "number" && step <= 0) {
        return `"${name}" needs a step greater than zero.`;
      }
    }
  }
  const keys = rows.map((r) => r.key);
  if (new Set(keys).size !== keys.length) return "Field keys must be unique.";
  return null;
}

/**
 * Edits the custom field schema of a built-in entity type or the field schema
 * of a custom type: typed fields, their options, number units and ranges,
 * sections, and their order. One editor serves every type.
 */
export function EntityFieldSchemaDialog({
  open,
  onOpenChange,
  ...editorProps
}: EntityFieldSchemaDialogProps) {
  const guarded = useDialogUnsavedChanges(open, onOpenChange);
  return (
    <Dialog open={open} onOpenChange={guarded.onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        {open && (
          <SchemaEditor
            {...editorProps}
            onDirtyChange={guarded.onDirtyChange}
            close={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

// Mounted fresh on every open, so it starts loading with no stale rows.
function SchemaEditor({
  projectSlug,
  target,
  entityTypeLabel,
  onDirtyChange,
  close,
}: Omit<EntityFieldSchemaDialogProps, "open" | "onOpenChange"> & {
  onDirtyChange: (dirty: boolean) => void;
  close: () => void;
}) {
  const [rows, setRows] = useState<FieldRowState[]>([]);
  // Built-in types only: the kinds the type defines, and as loaded.
  const [kinds, setKinds] = useState<string[]>([]);
  const [loadedKinds, setLoadedKinds] = useState<string[]>([]);
  // The rows as loaded, for the unsaved-changes check.
  const [loadedValues, setLoadedValues] = useState(editedValues([]));
  const { types, upsert } = useCustomTypes();
  const customTypes = types ?? [];
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nextRowId = useRef(0);

  const schemaPath =
    target.kind === "builtIn"
      ? `/projects/${projectSlug}/entity-schemas/${target.entityType}`
      : `/projects/${projectSlug}/entity-types/${target.typeSlug}`;

  useEffect(() => {
    let stale = false;
    // The schema itself is read fresh: the editor must start from what is
    // stored, whatever the shared state last saw.
    (target.kind === "builtIn"
      ? Promise.all([
          api<FieldDefinition[]>(schemaPath),
          api<string[]>(`${schemaPath}/kinds`),
        ]).then(([schema, storedKinds]) => {
          if (!stale) {
            const list = Array.isArray(storedKinds) ? storedKinds : [];
            setKinds(list);
            setLoadedKinds(list);
          }
          return schema;
        })
      : api<ItemType>(schemaPath).then((t) => t.fieldSchema)
    )
      .then((schema) => {
        if (stale) return;
        const loaded = (Array.isArray(schema) ? schema : []).map((f) =>
          toRow(f, nextRowId.current++),
        );
        setRows(loaded);
        setLoadedValues(editedValues(loaded));
      })
      .catch((err) => {
        if (stale) return;
        setLoadError(
          err instanceof ApiError
            ? err.message
            : "Couldn't load the field schema",
        );
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [schemaPath, target.kind, attempt]);

  const dirty =
    editedValues(rows) !== loadedValues ||
    JSON.stringify(kinds) !== JSON.stringify(loadedKinds);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const addField = () => {
    setRows((prev) => [
      ...prev,
      {
        rowId: nextRowId.current++,
        saved: false,
        keyEdited: false,
        key: "",
        label: "",
        type: "text",
        options: [newOption()],
        required: false,
        description: "",
        section: "",
        unit: "",
        minText: "",
        maxText: "",
        stepText: "",
        abilityModifier: false,
        signed: false,
        entityTypeId: "",
        kind: "",
        placement: "summary",
      },
    ]);
  };

  const removeField = (rowId: number) => {
    setRows((prev) => prev.filter((r) => r.rowId !== rowId));
  };

  const moveField = (rowId: number, offset: -1 | 1) => {
    setRows((prev) => {
      const from = prev.findIndex((r) => r.rowId === rowId);
      const to = from + offset;
      if (from < 0 || to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      if (!moved) return prev;
      next.splice(to, 0, moved);
      return next;
    });
  };

  const updateField = (rowId: number, patch: Partial<FieldRowState>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowId !== rowId) return r;
        const updated = { ...r, ...patch };
        if (patch.label !== undefined && !r.saved && !r.keyEdited) {
          updated.key = slugifyKey(patch.label);
        }
        return updated;
      }),
    );
  };

  const handleSave = async () => {
    const problem = validate(rows);
    if (problem) {
      setError(problem);
      return;
    }

    setSaving(true);
    setError(null);
    const fieldSchema = rows.map(toDefinition);
    try {
      if (target.kind === "builtIn") {
        // Fields and kinds are saved together, so a refused change saves
        // neither.
        await api(schemaPath, {
          method: "PUT",
          body: JSON.stringify({ fieldSchema, kinds }),
        });
      } else {
        upsert(
          await api<ItemTypeWithCount>(schemaPath, {
            method: "PATCH",
            body: JSON.stringify({ fieldSchema }),
          }),
        );
      }
      close();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to save field schema.",
      );
    } finally {
      setSaving(false);
    }
  };

  const noun = entityTypeLabel.toLowerCase();
  // Every section the type's fields use, offered to each field so a sheet's
  // sections are spelled one way.
  const sectionNames = [
    ...new Set(rows.map((r) => r.section.trim()).filter(Boolean)),
  ];

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {target.kind === "builtIn" ? "Custom fields" : "Fields"} for{" "}
          {entityTypeLabel}
        </DialogTitle>
        <DialogDescription>
          Define the fields every entry in {noun} has, such as stats with units
          and ranges. Changes apply to existing and new {noun}.
        </DialogDescription>
      </DialogHeader>

      {loading ? (
        <p className="py-8 text-center text-muted-foreground">Loading...</p>
      ) : loadError ? (
        <div
          role="alert"
          className="flex flex-col items-center gap-3 py-8 text-center"
        >
          <p className="text-sm text-destructive">{loadError}</p>
          <Button
            variant="outline"
            onClick={() => {
              setLoading(true);
              setLoadError(null);
              setAttempt((n) => n + 1);
            }}
          >
            Retry
          </Button>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {target.kind === "builtIn" && (
            <KindsEditor
              noun={noun}
              kinds={kinds}
              onChange={(next) => {
                setKinds(next);
                // A field of a removed kind applies to every entity again.
                setRows((prev) =>
                  prev.map((r) =>
                    r.kind && !next.includes(r.kind) ? { ...r, kind: "" } : r,
                  ),
                );
              }}
            />
          )}
          {rows.length === 0 && (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No fields yet. Add one below.
            </p>
          )}

          {rows.map((row, index) => (
            <FieldRow
              key={row.rowId}
              row={row}
              customTypes={customTypes}
              kinds={kinds}
              sectionNames={sectionNames}
              isFirst={index === 0}
              isLast={index === rows.length - 1}
              onChange={(patch) => updateField(row.rowId, patch)}
              onMove={(offset) => moveField(row.rowId, offset)}
              onRemove={() => removeField(row.rowId)}
            />
          ))}

          <Button
            variant="outline"
            size="sm"
            onClick={addField}
            className="w-full"
          >
            <Plus className="mr-1 h-4 w-4" />
            Add field
          </Button>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      )}

      <DialogFooter className="mt-4">
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button
          onClick={handleSave}
          disabled={saving || loading || loadError !== null}
        >
          {saving ? "Saving..." : "Save"}
        </Button>
      </DialogFooter>
    </>
  );
}

function FieldRow({
  row,
  customTypes,
  kinds,
  sectionNames,
  isFirst,
  isLast,
  onChange,
  onMove,
  onRemove,
}: {
  row: FieldRowState;
  customTypes: Pick<ItemType, "id" | "name">[];
  /** The type's kinds; empty for custom types, which have none. */
  kinds: string[];
  /** The sections the type's fields use, as suggestions. */
  sectionNames: string[];
  isFirst: boolean;
  isLast: boolean;
  onChange: (patch: Partial<FieldRowState>) => void;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
}) {
  const id = (part: string) => `field-${row.rowId}-${part}`;
  const name = row.label || "without a name";
  const refTargets = [
    ...BUILT_IN_TARGETS,
    ...customTypes.map((t) => ({ value: t.id, label: t.name })),
  ];

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-medium">
          {row.label.trim() || "New field"}
        </p>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Move field ${name} up`}
            className="h-7 w-7 text-muted-foreground"
            disabled={isFirst}
            onClick={() => onMove(-1)}
          >
            <ArrowUp className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Move field ${name} down`}
            className="h-7 w-7 text-muted-foreground"
            disabled={isLast}
            onClick={() => onMove(1)}
          >
            <ArrowDown className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Remove field ${name}`}
            className="h-7 w-7 text-muted-foreground hover:text-destructive"
            onClick={onRemove}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor={id("label")} className="text-xs">
          Name
        </Label>
        <Input
          id={id("label")}
          value={row.label}
          onChange={(e) => onChange({ label: e.target.value })}
          placeholder="e.g. Shield strength"
        />
      </div>

      <div className="space-y-1">
        <Label htmlFor={id("type")} className="text-xs">
          Type
        </Label>
        <Select
          value={row.type}
          onValueChange={(v) => {
            if (!v) return;
            const type = v as FieldType;
            // A field becoming a select starts with one blank option to fill.
            onChange(
              hasOptions(type) && row.options.length === 0
                ? { type, options: [newOption()] }
                : { type },
            );
          }}
        >
          <SelectTrigger id={id("type")} className="w-full">
            <SelectValue>
              {FIELD_TYPES.find((t) => t.value === row.type)?.label}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {FIELD_TYPES.map((t) => (
              <SelectItem key={t.value} value={t.value}>
                <span className="flex flex-col">
                  <span>{t.label}</span>
                  <span className="text-xs text-muted-foreground">
                    {t.hint}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {kinds.length > 0 && (
        <div className="space-y-1">
          <Label htmlFor={id("kind")} className="text-xs">
            Kind
          </Label>
          <Select
            value={row.kind || EVERY_KIND}
            onValueChange={(v) =>
              onChange({ kind: !v || v === EVERY_KIND ? "" : v })
            }
          >
            <SelectTrigger id={id("kind")} className="w-full">
              <SelectValue>{row.kind || "Every kind"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={EVERY_KIND}>Every kind</SelectItem>
              {kinds.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {kind}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="space-y-1">
        <Label htmlFor={id("placement")} className="text-xs">
          Show in
        </Label>
        <Select
          value={row.placement}
          onValueChange={(v) =>
            v && onChange({ placement: v as FieldPlacement })
          }
        >
          <SelectTrigger
            id={id("placement")}
            className="w-full"
            aria-describedby={id("placement-hint")}
          >
            <SelectValue>{PLACEMENT_LABELS[row.placement]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(["summary", "sheet"] as const).map((placement) => (
              <SelectItem key={placement} value={placement}>
                {PLACEMENT_LABELS[placement]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p id={id("placement-hint")} className="text-xs text-muted-foreground">
          The summary is beside the page&apos;s text. The sheet is in the main
          column, for stats.
        </p>
      </div>

      <div className="space-y-1">
        <Label htmlFor={id("section")} className="text-xs">
          Section
        </Label>
        <SuggestedValuePicker
          id={id("section")}
          label="Section"
          options={sectionNames.map((s) => ({ value: s, label: s }))}
          value={row.section}
          onValueChange={(section) => onChange({ section })}
          placeholder="No section"
          maxLength={SECTION_MAX_LENGTH}
          typeAhead
          describedBy={id("section-hint")}
        />
        <p id={id("section-hint")} className="text-xs text-muted-foreground">
          Fields that share a section are shown together under its name, such as
          Combat or Spells.
        </p>
      </div>

      <div className="space-y-1">
        <Label htmlFor={id("key")} className="text-xs">
          Key
        </Label>
        <Input
          id={id("key")}
          value={row.key}
          readOnly={row.saved}
          aria-describedby={id("key-hint")}
          onChange={(e) => onChange({ key: e.target.value, keyEdited: true })}
          placeholder="e.g. shield_strength"
          className="font-mono text-xs"
        />
        <p id={id("key-hint")} className="text-xs text-muted-foreground">
          {row.saved
            ? "Saved keys can't be renamed, because existing values are stored under them."
            : "How MCP and the API name this field. Made from the name unless you change it."}
        </p>
      </div>

      <div className="space-y-1">
        <Label htmlFor={id("description")} className="text-xs">
          Description
        </Label>
        <Input
          id={id("description")}
          value={row.description}
          aria-describedby={id("description-hint")}
          onChange={(e) => onChange({ description: e.target.value })}
          placeholder="e.g. Measured at full charge"
        />
        <p
          id={id("description-hint")}
          className="text-xs text-muted-foreground"
        >
          Shown in the empty field as a hint.
        </p>
      </div>

      {hasOptions(row.type) && (
        <OptionsEditor
          fieldName={name}
          options={row.options}
          onChange={(options) => onChange({ options })}
        />
      )}

      {row.type === "number" && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor={id("unit")} className="text-xs">
              Unit
            </Label>
            <Input
              id={id("unit")}
              value={row.unit}
              maxLength={24}
              onChange={(e) => onChange({ unit: e.target.value })}
              placeholder="e.g. MJ"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("min")} className="text-xs">
              Minimum
            </Label>
            <Input
              id={id("min")}
              type="number"
              step="any"
              value={row.minText}
              onChange={(e) => onChange({ minText: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("max")} className="text-xs">
              Maximum
            </Label>
            <Input
              id={id("max")}
              type="number"
              step="any"
              value={row.maxText}
              onChange={(e) => onChange({ maxText: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("step")} className="text-xs">
              Step
            </Label>
            <Input
              id={id("step")}
              type="number"
              step="any"
              min={0}
              value={row.stepText}
              onChange={(e) => onChange({ stepText: e.target.value })}
              placeholder="Any"
            />
          </div>
          <label
            htmlFor={id("ability-modifier")}
            className="col-span-full flex items-center gap-2 text-sm"
          >
            <input
              id={id("ability-modifier")}
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={row.abilityModifier}
              // A score shows its modifier signed, so the two don't combine.
              onChange={(e) =>
                onChange({
                  abilityModifier: e.target.checked,
                  ...(e.target.checked && { signed: false }),
                })
              }
            />
            Ability score: show its modifier, as in 16 (+3)
          </label>
          <label
            htmlFor={id("signed")}
            className="col-span-full flex items-center gap-2 text-sm"
          >
            <input
              id={id("signed")}
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={row.signed}
              onChange={(e) =>
                onChange({
                  signed: e.target.checked,
                  ...(e.target.checked && { abilityModifier: false }),
                })
              }
            />
            Bonus: show its sign, as in +3 or -1
          </label>
        </div>
      )}

      {row.type === "entity_ref" && (
        <div className="space-y-1">
          <Label htmlFor={id("refers-to")} className="text-xs">
            Refers to
          </Label>
          <Select
            value={row.entityTypeId || ANY_ENTITY}
            onValueChange={(v) =>
              onChange({ entityTypeId: !v || v === ANY_ENTITY ? "" : v })
            }
          >
            <SelectTrigger id={id("refers-to")} className="w-full">
              <SelectValue>
                {!row.entityTypeId
                  ? "Any entity"
                  : (refTargets.find((t) => t.value === row.entityTypeId)
                      ?.label ?? "A deleted type (any entity)")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY_ENTITY}>Any entity</SelectItem>
              {refTargets.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <label
        htmlFor={id("required")}
        className="flex items-center gap-2 text-sm"
      >
        <input
          id={id("required")}
          type="checkbox"
          className="h-4 w-4 accent-primary"
          checked={row.required}
          onChange={(e) => onChange({ required: e.target.checked })}
        />
        Required, asked for when creating a new entry
      </label>
    </div>
  );
}

/**
 * The choices of a select field, one input each. Enter in an option adds the
 * next one below it, and Backspace in an empty option removes it.
 */
function OptionsEditor({
  fieldName,
  options,
  onChange,
}: {
  fieldName: string;
  options: OptionState[];
  onChange: (options: OptionState[]) => void;
}) {
  // The option to focus once it renders: a new one, or the one above a
  // removed one. Its input focuses itself as it mounts or updates.
  const focusId = useRef<number | null>(null);
  const focusIfPending = (id: number, el: HTMLInputElement | null) => {
    if (el && focusId.current === id) {
      focusId.current = null;
      el.focus();
    }
  };

  const addAfter = (index: number) => {
    const option = newOption();
    focusId.current = option.id;
    onChange([
      ...options.slice(0, index + 1),
      option,
      ...options.slice(index + 1),
    ]);
  };

  const remove = (index: number) => {
    const next = options.filter((_, i) => i !== index);
    focusId.current = next[Math.max(0, index - 1)]?.id ?? null;
    onChange(next);
  };

  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 text-xs font-medium">Options</legend>
      {options.map((option, index) => (
        <div key={option.id} className="flex items-center gap-1.5">
          <Input
            ref={(el) => focusIfPending(option.id, el)}
            aria-label={`Option ${index + 1} of ${fieldName}`}
            value={option.value}
            placeholder={index === 0 ? "e.g. Light" : undefined}
            onChange={(e) =>
              onChange(
                options.map((o) =>
                  o.id === option.id ? { ...o, value: e.target.value } : o,
                ),
              )
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addAfter(index);
              } else if (
                e.key === "Backspace" &&
                option.value === "" &&
                options.length > 1
              ) {
                e.preventDefault();
                remove(index);
              }
            }}
          />
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Remove option ${option.value.trim() || index + 1}`}
            className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
            disabled={options.length === 1}
            onClick={() => remove(index)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
        onClick={() => addAfter(options.length - 1)}
      >
        <Plus className="h-4 w-4" />
        Add option
      </Button>
    </fieldset>
  );
}

const PLACEMENT_LABELS: Record<FieldPlacement, string> = {
  summary: "Summary",
  sheet: "Sheet",
};

/** The kind select's value for a field that applies to every kind. */
const EVERY_KIND = "__every__";

/**
 * The kinds a built-in type defines, such as Droid for characters, as
 * removable chips with a box to add one.
 */
function KindsEditor({
  noun,
  kinds,
  onChange,
}: {
  noun: string;
  kinds: string[];
  onChange: (kinds: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const kind = draft.trim();
    if (!kind) return;
    if (!kinds.some((k) => k.toLowerCase() === kind.toLowerCase())) {
      onChange([...kinds, kind]);
    }
    setDraft("");
  };
  return (
    <div className="space-y-1.5 rounded-lg border p-3">
      <Label htmlFor="kind-draft" className="text-xs">
        Kinds
      </Label>
      <p className="text-xs text-muted-foreground">
        Optional groups of {noun}, such as Droid or Clone. A field can belong to
        one kind; only {noun} of that kind have it.
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {kinds.map((kind) => (
          <span
            key={kind}
            className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs"
          >
            {kind}
            <button
              type="button"
              aria-label={`Remove kind ${kind}`}
              className="text-muted-foreground hover:text-foreground"
              onClick={() => onChange(kinds.filter((k) => k !== kind))}
            >
              <X aria-hidden className="size-3" />
            </button>
          </span>
        ))}
        <Input
          id="kind-draft"
          value={draft}
          maxLength={60}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="Add a kind"
          className="h-7 w-36 text-xs"
        />
        <Button type="button" variant="outline" size="sm" onClick={add}>
          Add
        </Button>
      </div>
    </div>
  );
}
