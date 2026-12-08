"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";
import type { Project } from "@loreum/types";
import { Button } from "@loreum/ui/button";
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
import { Textarea } from "@loreum/ui/textarea";
import type { ProjectTheme, ProjectVisibility } from "@loreum/types";
import {
  VISIBILITY_OPTIONS,
  VisibilitySelect,
} from "@/components/visibility-select";
import { ThemePicker } from "@/components/theme-picker";
import { rememberProjectThemes } from "@/lib/themes/runtime";

interface CreateProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (project: Project) => void;
}

export function CreateProjectDialog({
  open,
  onOpenChange,
  onCreated,
}: CreateProjectDialogProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<ProjectVisibility>("PRIVATE");
  const [theme, setTheme] = useState<ProjectTheme>("loreum");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName("");
    setDescription("");
    setVisibility("PRIVATE");
    setTheme("loreum");
    setError(null);
  };
  const dirty =
    name !== "" ||
    description !== "" ||
    visibility !== "PRIVATE" ||
    theme !== "loreum";
  const guardedOpenChange = useDialogCloseGuard(
    open,
    dirty,
    onOpenChange,
    reset,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setSubmitting(true);
    setError(null);

    let project: Project;
    try {
      project = await api<Project>("/projects", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || undefined,
          visibility,
          theme,
        }),
      });
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to create project",
      );
      return;
    } finally {
      setSubmitting(false);
    }
    // The new world's workspace opens in its theme before the project loads.
    rememberProjectThemes([{ slug: project.slug, theme: project.theme }]);
    reset();
    onCreated(project);
  };

  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      {/* Wide enough for the theme picker's two columns of previews. */}
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>
              Create a new worldbuilding project
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="name">Name</Label>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="My World"
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="A brief description of your world..."
                rows={3}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="visibility">Visibility</Label>
              <VisibilitySelect
                id="visibility"
                value={visibility}
                onChange={setVisibility}
                className="w-full"
              />
              <p className="text-xs text-muted-foreground">
                {
                  VISIBILITY_OPTIONS.find((o) => o.value === visibility)
                    ?.description
                }
                .
              </p>
            </div>
            <div className="space-y-2">
              <Label id="create-project-theme-label">Theme</Label>
              <ThemePicker
                aria-labelledby="create-project-theme-label"
                value={theme}
                onChange={setTheme}
              />
              <p className="text-xs text-muted-foreground">
                You can change the visibility and theme later in settings.
              </p>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>

          <DialogFooter className="mt-4">
            <Button type="submit" disabled={submitting || !name.trim()}>
              {submitting ? "Creating..." : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
