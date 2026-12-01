"use client";

import { useEffect, useRef, useState } from "react";
import type {
  FieldDefinition,
  FieldType,
  ItemType,
  ItemTypeWithCount,
} from "@loreum/types";
import { useCustomTypes } from "@/lib/custom-types-context";
import { api, ApiError } from "@/lib/api";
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
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";

const FIELD_TYPES: { value: FieldType; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "textarea", label: "Long text" },
  { value: "number", label: "Number" },
  { value: "boolean", label: "Yes / No" },
  { value: "select", label: "Select" },
  { value: "multi_select", label: "Multi-select" },
  { value: "date", label: "Date" },
  { value: "url", label: "URL" },
  { value: "entity_ref", label: "Entity reference" },
];

const ANY_ENTITY = "__any__";
const BUILT_IN_TARGETS = [
  { value: "CHARACTER", label: "Characters" },
  { value: "LOCATION", label: "Locations" },
  { value: "ORGANIZATION", label: "Organizations" },
];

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
  /** Raw comma-separated text, parsed on blur and on save. */
  optionsText: string;
  required: boolean;
  description?: string;
  section: string;
  unit: string;
  minText: string;
  maxText: string;
  stepText: string;
  /** A built-in type name or a custom type id; "" for any entity. */
  entityTypeId: string;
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

function parseOptions(text: string): string[] {
  return [
    ...new Set(
      text
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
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

function toRow(field: FieldDefinition, rowId: number): FieldRowState {
  return {
    rowId,
    saved: true,
    keyEdited: true,
    key: field.key,
    label: field.label,
    type: field.type,
    optionsText: (field.options ?? []).join(", "),
    required: field.required ?? false,
    description: field.description,
    section: field.section ?? "",
    unit: field.unit ?? "",
    minText: field.min !== undefined ? String(field.min) : "",
    maxText: field.max !== undefined ? String(field.max) : "",
    stepText: field.step !== undefined ? String(field.step) : "",
    entityTypeId: field.entityTypeId ?? "",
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
  if (hasOptions(row.type)) field.options = parseOptions(row.optionsText);
  if (row.required) field.required = true;
  if (row.description?.trim()) field.description = row.description.trim();
  if (row.section.trim()) field.section = row.section.trim();
  if (row.type === "number") {
    if (row.unit.trim()) field.unit = row.unit.trim();
    const min = parseNumber(row.minText);
    const max = parseNumber(row.maxText);
    const step = parseNumber(row.stepText);
    if (typeof min === "number") field.min = min;
    if (typeof max === "number") field.max = max;
    if (typeof step === "number") field.step = step;
  }
  if (row.type === "entity_ref" && row.entityTypeId) {
    field.entityTypeId = row.entityTypeId;
  }
  return field;
}

function validate(rows: FieldRowState[]): string | null {
  for (const r of rows) {
    const name = r.label.trim() || "A field";
    if (!r.label.trim()) return "Every field needs a label.";
    if (!r.saved && !KEY_PATTERN.test(r.key)) {
      return `The key "${r.key}" must be lowercase letters, digits and single underscores, e.g. shield_strength.`;
    }
    if (hasOptions(r.type) && parseOptions(r.optionsText).length === 0) {
      return `"${name}" needs at least one option.`;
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
 * of a custom type: typed fields, number units and ranges, sections, and their
 * order.
 */
export function EntityFieldSchemaDialog({
  open,
  onOpenChange,
  ...editorProps
}: EntityFieldSchemaDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        {open && (
          <SchemaEditor {...editorProps} close={() => onOpenChange(false)} />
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
  close,
}: Omit<EntityFieldSchemaDialogProps, "open" | "onOpenChange"> & {
  close: () => void;
}) {
  const [rows, setRows] = useState<FieldRowState[]>([]);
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
      ? api<FieldDefinition[]>(schemaPath)
      : api<ItemType>(schemaPath).then((t) => t.fieldSchema)
    )
      .then((schema) => {
        if (stale) return;
        setRows(
          (Array.isArray(schema) ? schema : []).map((f) =>
            toRow(f, nextRowId.current++),
          ),
        );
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
        optionsText: "",
        required: false,
        // A new field joins the section of the field above it, so building a
        // stat block section by section takes no retyping.
        section: prev.at(-1)?.section ?? "",
        unit: "",
        minText: "",
        maxText: "",
        stepText: "",
        entityTypeId: "",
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
        await api(schemaPath, {
          method: "PUT",
          body: JSON.stringify({ fieldSchema }),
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

  const sectionNames = [
    ...new Set(rows.map((r) => r.section.trim()).filter(Boolean)),
  ];
  const sectionListId = "field-schema-sections";
  const noun = entityTypeLabel.toLowerCase();

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {target.kind === "builtIn" ? "Custom fields" : "Fields"} for{" "}
          {entityTypeLabel}
        </DialogTitle>
        <DialogDescription>
          Define the fields every entry in {noun} has, such as stats with units
          and ranges. Fields that share a section are shown together. Changes
          apply to existing and new {noun}.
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
          {rows.length === 0 && (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No fields yet. Add one below.
            </p>
          )}

          <datalist id={sectionListId}>
            {sectionNames.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>

          {rows.map((row, index) => (
            <FieldRow
              key={row.rowId}
              row={row}
              sectionListId={sectionListId}
              customTypes={customTypes}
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
  sectionListId,
  customTypes,
  isFirst,
  isLast,
  onChange,
  onMove,
  onRemove,
}: {
  row: FieldRowState;
  sectionListId: string;
  customTypes: Pick<ItemType, "id" | "name">[];
  isFirst: boolean;
  isLast: boolean;
  onChange: (patch: Partial<FieldRowState>) => void;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
}) {
  const id = (part: string) => `field-${row.rowId}-${part}`;
  const name = row.label || "without a label";
  const refTargets = [
    ...BUILT_IN_TARGETS,
    ...customTypes.map((t) => ({ value: t.id, label: t.name })),
  ];

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex items-start gap-2">
        <div className="grid flex-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor={id("label")} className="text-xs">
              Label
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
              onValueChange={(v) => v && onChange({ type: v as FieldType })}
            >
              <SelectTrigger id={id("type")} className="w-full">
                <SelectValue>
                  {FIELD_TYPES.find((t) => t.value === row.type)?.label}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {FIELD_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("key")} className="text-xs">
              Key
            </Label>
            <Input
              id={id("key")}
              value={row.key}
              readOnly={row.saved}
              aria-describedby={row.saved ? id("key-hint") : undefined}
              onChange={(e) =>
                onChange({ key: e.target.value, keyEdited: true })
              }
              placeholder="e.g. shield_strength"
              className="font-mono text-xs"
            />
            {row.saved && (
              <p id={id("key-hint")} className="text-xs text-muted-foreground">
                Saved keys can&apos;t be renamed, because existing values are
                stored under them.
              </p>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("section")} className="text-xs">
              Section
            </Label>
            <Input
              id={id("section")}
              value={row.section}
              list={sectionListId}
              onChange={(e) => onChange({ section: e.target.value })}
              placeholder="e.g. Defense"
            />
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-center gap-0.5 pt-5">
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

      {hasOptions(row.type) && (
        <div className="space-y-1">
          <Label htmlFor={id("options")} className="text-xs">
            Options (comma-separated)
          </Label>
          <Input
            id={id("options")}
            value={row.optionsText}
            onChange={(e) => onChange({ optionsText: e.target.value })}
            onBlur={() =>
              onChange({
                optionsText: parseOptions(row.optionsText).join(", "),
              })
            }
            placeholder="e.g. Light, Medium, Heavy"
          />
        </div>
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
          <p className="col-span-full text-xs text-muted-foreground">
            With both a minimum and a maximum, the value is also shown as a bar.
          </p>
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
