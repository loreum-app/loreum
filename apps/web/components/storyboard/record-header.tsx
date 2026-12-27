"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { SignalDot } from "@/components/signal-panel";
import { WhenWritable } from "@/lib/project-context";
import { wordsOf } from "@/lib/live/use-meanwhile";
import {
  SectionEditButton,
  SectionForm,
  useSectionEdit,
} from "@/components/workspace/section-edit";
import { SmoothHeight } from "@/components/workspace/smooth-height";

/**
 * Top of a storyboard record (a work or a plotline): eyebrow, title, and a
 * line of facts. The title is its own section with an Edit button, as on
 * entity and lore records. Delete asks for confirmation first; a read-only
 * world hides it.
 */
export function RecordHeader({
  eyebrow,
  title,
  titleLabel,
  draftKey,
  onSaveTitle,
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
  /** The field's name, e.g. "Title" or "Name": the input's label and "Edit {label}". */
  titleLabel: string;
  /** From sectionDraftKey. */
  draftKey: string;
  /** Receives the trimmed title; reject to keep the form open with the error. */
  onSaveTitle: (title: string) => Promise<void>;
  deleteTitle: string;
  deleteDescription: string;
  deleteLabel: string;
  /** Runs after the user confirms; reject to show the error in the dialog. */
  onDelete: () => Promise<void>;
  /** A short line under the title, e.g. status and word count. */
  meta?: React.ReactNode;
  /** An error from elsewhere on the page, such as a failed reorder. */
  error?: string | null;
  /** Extra buttons shown before Delete. */
  actions?: React.ReactNode;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const section = useSectionEdit({
    draftKey,
    initial: title,
    meanwhile: wordsOf({ "": titleLabel }),
    validate: (edited) =>
      edited.trim() ? null : `Enter a ${titleLabel.toLowerCase()}.`,
    onSave: (edited) => onSaveTitle(edited.trim()),
  });

  return (
    <header>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="eyebrow flex items-center gap-2.5 pt-1 text-muted-foreground">
          <SignalDot />
          {eyebrow}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          <WhenWritable>
            <Button
              variant="ghost"
              onClick={() => setConfirmingDelete(true)}
              className="text-muted-foreground hover:text-destructive"
            >
              <Trash2 />
              Delete
            </Button>
          </WhenWritable>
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

      <SmoothHeight view={section.editing}>
        {section.editing ? (
          <SectionForm section={section} className="mt-3 max-w-[70ch]">
            <div className="space-y-1">
              <Label htmlFor="record-title">{titleLabel}</Label>
              <Input
                id="record-title"
                value={section.values}
                onChange={(e) => section.setValues(e.target.value)}
                className="h-12 font-display text-2xl font-semibold tracking-[-0.03em]"
              />
            </div>
          </SectionForm>
        ) : (
          <div className="mt-2 flex items-start justify-between gap-3">
            <h1 className="min-w-0 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em] [overflow-wrap:anywhere]">
              {title}
            </h1>
            <SectionEditButton
              section={section}
              label={titleLabel.toLowerCase()}
              className="mt-1 shrink-0"
            />
          </div>
        )}
      </SmoothHeight>
      {meta && <div className="mt-2 text-sm text-muted-foreground">{meta}</div>}
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}
    </header>
  );
}
