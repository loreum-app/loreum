"use client";

import { useState } from "react";
import Link from "next/link";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { SignalDot } from "@/components/signal-panel";

export interface Crumb {
  label: string;
  href?: string;
}

/**
 * Top of a lore article: the category and parent breadcrumb, the title, and
 * the page-wide edit controls. It mirrors the entity header without the
 * portrait, since articles have none. Delete asks for confirmation first.
 */
export function ArticleHeader({
  trail,
  title,
  editTitle,
  onEditTitleChange,
  editing,
  saving,
  onEdit,
  onSave,
  onCancel,
  onDelete,
  hasSubArticles,
  error,
}: {
  trail: Crumb[];
  title: string;
  editTitle: string;
  onEditTitleChange: (title: string) => void;
  editing: boolean;
  saving: boolean;
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
  /** Runs after the user confirms; reject to show the error in the dialog. */
  onDelete: () => Promise<void>;
  hasSubArticles: boolean;
  error?: string | null;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  return (
    <header>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <nav aria-label="Breadcrumb" className="pt-1">
          <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {trail.map((crumb, index) => (
              <li
                key={`${crumb.label}-${index}`}
                className="flex items-center gap-2"
              >
                {index === 0 && <SignalDot />}
                {crumb.href ? (
                  <Link href={crumb.href} className="hover:text-foreground">
                    {crumb.label}
                  </Link>
                ) : (
                  <span>{crumb.label}</span>
                )}
                {index < trail.length - 1 && <span aria-hidden>/</span>}
              </li>
            ))}
          </ol>
        </nav>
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
        title={`Delete ${title}?`}
        description={
          hasSubArticles
            ? "This removes the article from your world. Its sub-articles stay and move to the top level of their categories. You can restore it from the project history."
            : "This removes the article from your world. You can restore it from the project history."
        }
        confirmLabel="Delete article"
        onConfirm={onDelete}
      />

      {editing ? (
        <Input
          aria-label="Title"
          value={editTitle}
          onChange={(e) => onEditTitleChange(e.target.value)}
          className="mt-3 h-12 font-display text-2xl font-semibold tracking-[-0.03em]"
        />
      ) : (
        <h1 className="mt-3 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em]">
          {title}
        </h1>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}
    </header>
  );
}
