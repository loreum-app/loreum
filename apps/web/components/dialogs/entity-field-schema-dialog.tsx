"use client";

import { useEffect, useRef, useState } from "react";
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
import { Plus, Trash2 } from "lucide-react";

const FIELD_TYPES = [
  { value: "text", label: "Text" },
  { value: "textarea", label: "Long text" },
  { value: "number", label: "Number" },
  { value: "boolean", label: "Yes / No" },
  { value: "select", label: "Select" },
  { value: "multi_select", label: "Multi-select" },
  { value: "date", label: "Date" },
  { value: "url", label: "URL" },
] as const;

// Mirrors the API's rule for new keys: lowercase letters, digits, single
// underscores. Saved keys are kept as stored, whatever their format.
const KEY_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

interface FieldDefinition {
  key: string;
  label: string;
  type: string;
  options?: string[];
  required?: boolean;
  description?: string;
}

/** A field as edited in the dialog. */
interface FieldRowState {
  rowId: number;
  /** Already stored: its key is fixed, since entity values are keyed by it. */
  saved: boolean;
  /** For new rows, whether the key was typed rather than derived from the label. */
  keyEdited: boolean;
  key: string;
  label: string;
  type: string;
  /** Raw comma-separated text, parsed on blur and on save. */
  optionsText: string;
  required?: boolean;
  description?: string;
}

interface EntityFieldSchemaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  entityType: "CHARACTER" | "LOCATION" | "ORGANIZATION";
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

export function EntityFieldSchemaDialog({
  open,
  onOpenChange,
  projectSlug,
  entityType,
  entityTypeLabel,
}: EntityFieldSchemaDialogProps) {
  const [rows, setRows] = useState<FieldRowState[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nextRowId = useRef(0);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    setLoading(true);
    setLoadError(null);
    setError(null);
    api<FieldDefinition[]>(
      `/projects/${projectSlug}/entity-schemas/${entityType}`,
    )
      .then((data) => {
        if (stale) return;
        setRows(
          (Array.isArray(data) ? data : []).map((f) => ({
            rowId: nextRowId.current++,
            saved: true,
            keyEdited: true,
            key: f.key,
            label: f.label,
            type: f.type,
            optionsText: (f.options ?? []).join(", "),
            required: f.required,
            description: f.description,
          })),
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
  }, [open, projectSlug, entityType, attempt]);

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
      },
    ]);
  };

  const removeField = (rowId: number) => {
    setRows((prev) => prev.filter((r) => r.rowId !== rowId));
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

  const validate = (): string | null => {
    for (const r of rows) {
      if (!r.label.trim()) return "Every field needs a label.";
      if (!r.saved && !KEY_PATTERN.test(r.key)) {
        return `The key "${r.key}" must be lowercase letters, digits and single underscores, e.g. eye_color.`;
      }
      if (hasOptions(r.type) && parseOptions(r.optionsText).length === 0) {
        return `"${r.label}" needs at least one option.`;
      }
    }
    const keys = rows.map((r) => r.key);
    if (new Set(keys).size !== keys.length) return "Field keys must be unique.";
    return null;
  };

  const handleSave = async () => {
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await api(`/projects/${projectSlug}/entity-schemas/${entityType}`, {
        method: "PUT",
        body: JSON.stringify({
          fieldSchema: rows.map((r) => ({
            key: r.key,
            label: r.label.trim(),
            type: r.type,
            ...(hasOptions(r.type)
              ? { options: parseOptions(r.optionsText) }
              : {}),
            ...(r.required ? { required: true } : {}),
            ...(r.description?.trim()
              ? { description: r.description.trim() }
              : {}),
          })),
        }),
      });
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to save field schema.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Custom fields for {entityTypeLabel}</DialogTitle>
          <DialogDescription>
            Define custom fields that appear on every{" "}
            {entityTypeLabel.toLowerCase()} in this project. Changes apply to
            all existing and new {entityTypeLabel.toLowerCase()}.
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
            <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </Button>
          </div>
        ) : (
          <div className="space-y-4 mt-4">
            {rows.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-4">
                No custom fields defined yet. Add one below.
              </p>
            )}

            {rows.map((row) => (
              <FieldRow
                key={row.rowId}
                row={row}
                onChange={(patch) => updateField(row.rowId, patch)}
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
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={handleSave}
            disabled={saving || loading || loadError !== null}
          >
            {saving ? "Saving..." : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FieldRow({
  row,
  onChange,
  onRemove,
}: {
  row: FieldRowState;
  onChange: (patch: Partial<FieldRowState>) => void;
  onRemove: () => void;
}) {
  const id = (part: string) => `field-${row.rowId}-${part}`;

  return (
    <div className="rounded-lg border p-3 space-y-3">
      <div className="flex items-start gap-2">
        <div className="flex-1 space-y-2">
          <div className="space-y-1">
            <Label htmlFor={id("label")} className="text-xs">
              Label
            </Label>
            <Input
              id={id("label")}
              value={row.label}
              onChange={(e) => onChange({ label: e.target.value })}
              placeholder="e.g. Strength"
            />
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
              placeholder="e.g. strength"
              className="font-mono text-xs"
            />
            {row.saved && (
              <p id={id("key-hint")} className="text-xs text-muted-foreground">
                Saved keys can&apos;t be renamed: existing values are stored
                under this key and would be orphaned.
              </p>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("type")} className="text-xs">
              Type
            </Label>
            <Select
              value={row.type}
              onValueChange={(v) => v && onChange({ type: v })}
            >
              <SelectTrigger id={id("type")}>
                <SelectValue />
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
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Remove field ${row.label || "without a label"}`}
          className="mt-5 h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
          onClick={onRemove}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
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
            placeholder="e.g. Option A, Option B, Option C"
          />
        </div>
      )}
    </div>
  );
}
