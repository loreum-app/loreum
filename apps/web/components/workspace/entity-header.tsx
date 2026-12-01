"use client";

import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { SignalDot } from "@/components/signal-panel";
import { EntityPortrait } from "./entity-portrait";

/**
 * Top of an entity record: portrait slot, type, name, lede, and tags, with
 * the edit controls. Editing is page-wide (one Save for every section), so
 * the controls swap between Edit and Cancel / Save here. Delete asks for
 * confirmation first.
 */
export function EntityHeader({
  kind,
  icon,
  iconColor,
  imageUrl,
  name,
  editName,
  onEditNameChange,
  editing,
  saving,
  onEdit,
  onSave,
  onCancel,
  onDelete,
  error,
  lede,
  tags,
}: {
  kind: string;
  icon: LucideIcon;
  /** A custom type's color for the portrait's fallback icon. */
  iconColor?: string | null;
  imageUrl: string | null | undefined;
  name: string;
  editName: string;
  onEditNameChange: (name: string) => void;
  editing: boolean;
  saving: boolean;
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
  /** Runs after the user confirms; reject to show the error in the dialog. */
  onDelete: () => Promise<void>;
  error?: string | null;
  /** Summary, read or edit form. */
  lede?: React.ReactNode;
  tags?: React.ReactNode;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  return (
    <header className="flex flex-col gap-6 sm:flex-row sm:items-start">
      <EntityPortrait
        imageUrl={imageUrl}
        name={name}
        icon={icon}
        iconColor={iconColor}
      />

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="eyebrow flex items-center gap-2.5 pt-1 text-muted-foreground">
            <SignalDot />
            {kind}
          </p>
          <div className="flex items-center gap-2">
            {editing ? (
              <>
                <Button variant="ghost" onClick={onCancel} disabled={saving}>
                  Cancel
                </Button>
                <Button onClick={onSave} disabled={saving}>
                  {saving ? "Saving..." : "Save changes"}
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={onEdit}>
                  <Pencil />
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => setConfirmingDelete(true)}
                  className="text-muted-foreground hover:text-destructive"
                >
                  <Trash2 />
                  Delete
                </Button>
              </>
            )}
          </div>
        </div>
        <ConfirmDeleteDialog
          open={confirmingDelete}
          onOpenChange={setConfirmingDelete}
          title={`Delete ${name}?`}
          description={`This removes the ${kind.toLowerCase()} and its relationships from your world. You can restore it from the project history.`}
          confirmLabel={`Delete ${kind.toLowerCase()}`}
          onConfirm={onDelete}
        />

        {editing ? (
          <Input
            aria-label="Name"
            value={editName}
            onChange={(e) => onEditNameChange(e.target.value)}
            className="mt-3 h-12 font-display text-2xl font-semibold tracking-[-0.03em]"
          />
        ) : (
          <h1 className="mt-2 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em]">
            {name}
          </h1>
        )}

        {lede && <div className="mt-3 max-w-[70ch]">{lede}</div>}
        {tags}
        {error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </header>
  );
}
