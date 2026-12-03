"use client";

import { useEffect, useState } from "react";
import type { LucideIcon } from "lucide-react";
import type {
  BuiltInEntityType,
  BuiltInTypeAppearance,
  UpdateBuiltInTypeAppearanceRequest,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { useDialogUnsavedChanges } from "@/lib/unsaved-changes";
import { useBuiltInTypeColors } from "@/lib/built-in-type-colors-context";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Label } from "@loreum/ui/label";
import {
  EntityTypeColorPicker,
  pickerColor,
} from "@/components/entity-type-color-picker";

interface EditBuiltInTypeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  entityType: BuiltInEntityType;
  /** Plural, e.g. "Characters". */
  title: string;
  icon: LucideIcon;
}

/**
 * Chooses the icon color of a built-in type (Characters, Locations, or
 * Organizations) for one project, with the same color picker custom types
 * use. The name and icon of a built-in type are fixed.
 */
export function EditBuiltInTypeDialog({
  open,
  onOpenChange,
  ...formProps
}: EditBuiltInTypeDialogProps) {
  const guarded = useDialogUnsavedChanges(open, onOpenChange);
  return (
    <Dialog open={open} onOpenChange={guarded.onOpenChange}>
      <DialogContent>
        {open && (
          <BuiltInTypeForm
            {...formProps}
            onDirtyChange={guarded.onDirtyChange}
            close={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

// Mounted fresh on every open, so initial state comes from the stored color.
function BuiltInTypeForm({
  projectSlug,
  entityType,
  title,
  icon: Icon,
  onDirtyChange,
  close,
}: Omit<EditBuiltInTypeDialogProps, "open" | "onOpenChange"> & {
  onDirtyChange: (dirty: boolean) => void;
  close: () => void;
}) {
  const { colors, error: loadError, setColor } = useBuiltInTypeColors();
  const stored = colors?.[entityType] ?? null;
  // Null until a color is picked: the type keeps the default look, which is
  // the surrounding text color rather than the picker's starting swatch.
  const [color, setDraftColor] = useState<string | null>(stored);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty = color !== stored;
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const save = async (next: string | null) => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const body: UpdateBuiltInTypeAppearanceRequest = { color: next };
      const saved = await api<BuiltInTypeAppearance>(
        `/projects/${projectSlug}/built-in-types/${entityType}`,
        { method: "PUT", body: JSON.stringify(body) },
      );
      setColor(saved.entityType, saved.color);
      close();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : `Couldn't save the color`,
      );
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save(color);
      }}
    >
      <DialogHeader>
        <DialogTitle>Edit {title}</DialogTitle>
        <DialogDescription>
          Choose the color of the {title.toLowerCase()} icon in the sidebar,
          lists, and the public wiki.
        </DialogDescription>
      </DialogHeader>

      <div className="mt-4 space-y-2">
        <Label htmlFor="ebt-color">Color</Label>
        <div className="flex items-center gap-3">
          <EntityTypeColorPicker
            id="ebt-color"
            value={pickerColor(color)}
            onChange={setDraftColor}
          />
          <span className="flex size-9 items-center justify-center rounded-lg border bg-background">
            <Icon
              aria-hidden
              className="size-4"
              style={color ? { color } : undefined}
            />
          </span>
          {color === null && (
            <span className="text-sm text-muted-foreground">Default color</span>
          )}
        </div>
        {loadError && <p className="text-sm text-destructive">{loadError}</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>

      <DialogFooter className="mt-4 sm:justify-between">
        <Button
          type="button"
          variant="ghost"
          onClick={() => void save(null)}
          disabled={submitting || stored === null}
        >
          Use default color
        </Button>
        <Button type="submit" disabled={submitting || color === stored}>
          {submitting ? "Saving..." : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}
