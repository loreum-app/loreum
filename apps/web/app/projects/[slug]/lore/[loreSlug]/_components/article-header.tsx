"use client";

import { useState } from "react";
import Link from "next/link";
import { Trash2 } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { SignalDot } from "@/components/signal-panel";
import { SecretBadge, SecretSwitch } from "@/components/secret-controls";
import { WhenWritable } from "@/lib/project-context";
import {
  SectionEditButton,
  SectionForm,
  useSectionEdit,
} from "@/components/workspace/section-edit";

export interface Crumb {
  label: string;
  href?: string;
}

/**
 * Top of a lore article: the category and parent breadcrumb and the title,
 * which is its own section with an Edit button, together with the Secret
 * switch. It mirrors the entity header. Delete asks for confirmation first;
 * a read-only world hides it.
 */
export function ArticleHeader({
  trail,
  title,
  secret,
  draftKey,
  onSave,
  onDelete,
  hasSubArticles,
}: {
  trail: Crumb[];
  title: string;
  /** Hidden from players and the public wiki. */
  secret: boolean;
  /** From sectionDraftKey. */
  draftKey: string;
  /** Receives the trimmed title and the secret flag. */
  onSave: (values: { title: string; secret: boolean }) => Promise<void>;
  /** Runs after the user confirms; reject to show the error in the dialog. */
  onDelete: () => Promise<void>;
  hasSubArticles: boolean;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const section = useSectionEdit({
    draftKey,
    initial: { title, secret },
    validate: (edited) => (edited.title.trim() ? null : "Enter a title."),
    onSave: (edited) =>
      onSave({ title: edited.title.trim(), secret: edited.secret }),
  });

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

      {section.editing ? (
        <SectionForm section={section} className="mt-3 max-w-[70ch]">
          <div className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="article-title">Title</Label>
              <Input
                id="article-title"
                value={section.values.title}
                onChange={(e) =>
                  section.setValues((v) => ({ ...v, title: e.target.value }))
                }
                className="h-12 font-display text-2xl font-semibold tracking-[-0.03em]"
              />
            </div>
            <SecretSwitch
              id="article-secret"
              checked={section.values.secret}
              onCheckedChange={(checked) =>
                section.setValues((v) => ({ ...v, secret: checked }))
              }
            />
          </div>
        </SectionForm>
      ) : (
        <div className="mt-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em] [overflow-wrap:anywhere]">
              {title}
            </h1>
            {secret && <SecretBadge className="mt-2" />}
          </div>
          <SectionEditButton
            section={section}
            label="title"
            className="mt-1 shrink-0"
          />
        </div>
      )}
    </header>
  );
}
