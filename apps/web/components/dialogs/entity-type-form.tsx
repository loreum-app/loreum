"use client";

import { useEffect, useState } from "react";
import type { ItemType } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { DialogFooter } from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { Switch } from "@loreum/ui/switch";
import { Textarea } from "@loreum/ui/textarea";
import {
  EntityTypeColorPicker,
  pickerColor,
} from "@/components/entity-type-color-picker";
import { EntityTypeIconPicker } from "@/components/entity-type-icon-picker";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

export interface EntityTypeValues {
  name: string;
  description: string;
  icon: string;
  color: string;
  actsAsCharacter: boolean;
}

export function entityTypeValues(
  type?: Pick<
    ItemType,
    "name" | "description" | "icon" | "color" | "actsAsCharacter"
  >,
): EntityTypeValues {
  return {
    name: type?.name ?? "",
    description: type?.description ?? "",
    icon: type?.icon ?? "",
    color: pickerColor(type?.color),
    actsAsCharacter: type?.actsAsCharacter ?? false,
  };
}

/**
 * The fields of a custom entity type, for adding one and for editing one.
 * `initial` is read when the form mounts.
 */
export function EntityTypeForm({
  initial,
  hasQuests,
  save,
  failure,
  submitLabel,
  savingLabel,
  secondaryAction,
  onDirtyChange,
  autoFocus = false,
  children,
}: {
  initial: EntityTypeValues;
  /** The world has quests, where a type's records can act as characters. */
  hasQuests: boolean;
  /** Saves the trimmed values. Its error is shown in the form. */
  save: (values: EntityTypeValues) => Promise<void>;
  /** Shown when saving fails without an answer from the server. */
  failure: string;
  submitLabel: string;
  savingLabel: string;
  /** A button at the other end of the footer, such as Delete type. */
  secondaryAction?: (saving: boolean) => React.ReactNode;
  onDirtyChange: (dirty: boolean) => void;
  autoFocus?: boolean;
  /** More content under the fields. */
  children?: React.ReactNode;
}) {
  const [opened] = useState(initial);
  const [values, setValues] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<EntityTypeValues>) =>
    setValues((current) => ({ ...current, ...change }));

  const dirty = (Object.keys(opened) as (keyof EntityTypeValues)[]).some(
    (key) => values[key] !== opened[key],
  );
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!values.name.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await save({
        ...values,
        name: values.name.trim(),
        description: values.description.trim(),
        icon: values.icon.trim(),
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : failure);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <div className="mt-4 space-y-4">
        <div className="space-y-2">
          <Label htmlFor="entity-type-name">Name</Label>
          <Input
            id="entity-type-name"
            value={values.name}
            onChange={(e) => set({ name: e.target.value })}
            maxLength={50}
            autoFocus={autoFocus}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="entity-type-description">Description</Label>
          <Textarea
            id="entity-type-description"
            value={values.description}
            onChange={(e) => set({ description: e.target.value })}
            placeholder={
              values.name || opened.name
                ? `${values.name || opened.name} in your world`
                : undefined
            }
            maxLength={500}
          />
        </div>
        <div className="flex gap-4">
          <div className="min-w-0 flex-1 space-y-2">
            <Label htmlFor="entity-type-icon">Icon</Label>
            <EntityTypeIconPicker
              id="entity-type-icon"
              value={values.icon}
              color={values.color}
              onChange={(icon) => set({ icon })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="entity-type-color">Color</Label>
            <EntityTypeColorPicker
              id="entity-type-color"
              value={values.color}
              onChange={(color) => set({ color })}
            />
          </div>
        </div>
        {hasQuests && (
          <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <div className="space-y-1">
              <Label htmlFor="entity-type-characters">
                These are characters
              </Label>
              <p
                id="entity-type-characters-hint"
                className="text-sm text-muted-foreground"
              >
                They can speak in conversations, give quests, and appear on a
                quest&apos;s cards.
              </p>
            </div>
            <Switch
              id="entity-type-characters"
              aria-describedby="entity-type-characters-hint"
              checked={values.actsAsCharacter}
              onCheckedChange={(actsAsCharacter) => set({ actsAsCharacter })}
            />
          </div>
        )}
        {children}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <DialogFooter
        className={cn("mt-4", secondaryAction && "sm:justify-between")}
      >
        {secondaryAction?.(saving)}
        <Button type="submit" disabled={saving || !values.name.trim()}>
          {saving ? savingLabel : submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}
