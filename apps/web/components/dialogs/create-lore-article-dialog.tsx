"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";
import type { LoreArticle } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { SecretSwitch } from "@/components/secret-controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { CategoryPicker } from "@/components/lore/category-picker";

interface CreateLoreArticleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  /** Existing category names, in display order. */
  categories: string[];
  /** Category preselected when the dialog opens. */
  defaultCategory?: string | null;
  /** Creates the article as a sub-article of this one. */
  parentArticle?: { slug: string; title: string } | null;
  onCreated: (article: LoreArticle) => void;
}

export function CreateLoreArticleDialog({
  open,
  onOpenChange,
  projectSlug,
  categories,
  defaultCategory,
  parentArticle,
  onCreated,
}: CreateLoreArticleDialogProps) {
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [category, setCategory] = useState("");
  const [secret, setSecret] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setTitle("");
    setContent("");
    setCategory(defaultCategory ?? "");
    setSecret(false);
    setError(null);
  };
  const dirty =
    title !== "" ||
    content !== "" ||
    category !== (defaultCategory ?? "") ||
    secret;
  const guardedOpenChange = useDialogCloseGuard(
    open,
    dirty,
    onOpenChange,
    reset,
  );

  // Each opening starts from the caller's default category.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setCategory(defaultCategory ?? "");
      setError(null);
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;

    setSubmitting(true);
    setError(null);

    try {
      const article = await api<LoreArticle>(`/projects/${projectSlug}/lore`, {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          content: content.trim(),
          category: category.trim() || undefined,
          parentArticleSlug: parentArticle?.slug,
          secret,
        }),
      });
      reset();
      onCreated(article);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't create the article",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>
              {parentArticle ? "New sub-article" : "New lore article"}
            </DialogTitle>
            <DialogDescription>
              {parentArticle
                ? `Write a sub-article of ${parentArticle.title}.`
                : "Document a piece of your world's lore."}
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="lore-title">Title</Label>
              <Input
                id="lore-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="The One Ring"
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label>Category</Label>
              <CategoryPicker
                categories={categories}
                value={category}
                onValueChange={setCategory}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lore-content">Content</Label>
              <ReferenceTextarea
                projectSlug={projectSlug}
                id="lore-content"
                value={content}
                onValueChange={(value) => setContent(value)}
                placeholder="Open with a short summary, then add ## headings for sections."
                rows={6}
              />
            </div>
            <SecretSwitch
              id="lore-secret"
              checked={secret}
              onCheckedChange={setSecret}
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>

          <DialogFooter className="mt-4">
            <Button
              type="submit"
              disabled={submitting || !title.trim() || !content.trim()}
            >
              {submitting ? "Creating..." : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
