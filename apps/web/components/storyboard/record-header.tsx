"use client";

import { useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { SignalDot } from "@/components/signal-panel";

/**
 * Top of a storyboard record (a work or a plotline): eyebrow, title, a line
 * of facts, and the page-wide Edit, Cancel / Save, and Delete controls. Delete
 * asks for confirmation first.
 */
export function RecordHeader({
  eyebrow,
  title,
  titleLabel,
  editTitle,
  onEditTitleChange,
  editing,
  saving,
  onEdit,
  onSave,
  onCancel,
  deleteTitle,
  deleteDescription,
  deleteLabel,
  onDelete,
  meta,
  error,
  actions,
}: {
  eyebrow: string;
  title: string;
  /** Accessible label of the title input, e.g. "Title" or "Name". */
  titleLabel: string;
  editTitle: string;
  onEditTitleChange: (title: string) => void;
  editing: boolean;
  saving: boolean;
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
  deleteTitle: string;
  deleteDescription: string;
  deleteLabel: string;
  /** Runs after the user confirms; reject to show the error in the dialog. */
  onDelete: () => Promise<void>;
  /** A short line under the title, e.g. status and word count. */
  meta?: React.ReactNode;
  error?: string | null;
  /** Extra buttons shown beside Edit when not editing. */
  actions?: React.ReactNode;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  return (
    <header>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="eyebrow flex items-center gap-2.5 pt-1 text-muted-foreground">
          <SignalDot />
          {eyebrow}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {editing ? (
            <>
              <Button variant="ghost" onClick={onCancel} disabled={saving}>
                Cancel
              </Button>
              <Button onClick={onSave} disabled={saving || !editTitle.trim()}>
                {saving ? "Saving..." : "Save changes"}
              </Button>
            </>
          ) : (
            <>
              {actions}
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
        title={deleteTitle}
        description={deleteDescription}
        confirmLabel={deleteLabel}
        onConfirm={onDelete}
      />

      {editing ? (
        <Input
          aria-label={titleLabel}
          value={editTitle}
          onChange={(e) => onEditTitleChange(e.target.value)}
          className="mt-3 h-12 font-display text-2xl font-semibold tracking-[-0.03em]"
        />
      ) : (
        <h1 className="mt-2 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em]">
          {title}
        </h1>
      )}
      {meta && <div className="mt-2 text-sm text-muted-foreground">{meta}</div>}
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}
    </header>
  );
}
