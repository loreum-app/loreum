"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import {
  clearDraft,
  clearRecordDrafts,
  draftKey,
  restoreDraft,
  useRestoredDraft,
  useStoredDraft,
} from "@/lib/drafts";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { useWorldAccess } from "@/lib/members";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { usePlainProjectSetting } from "@/lib/use-plain-project-setting";
import type { Project, ProjectVisibility } from "@loreum/types";
import {
  VISIBILITY_OPTIONS,
  VisibilitySelect,
} from "@/components/visibility-select";
import Link from "next/link";
import { Globe } from "lucide-react";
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
import { Switch } from "@loreum/ui/switch";
import { Textarea } from "@loreum/ui/textarea";

interface DetailsFields {
  name: string;
  description: string;
  visibility: ProjectVisibility;
}

function fieldsFrom(project: Project): DetailsFields {
  return {
    name: project.name,
    description: project.description ?? "",
    visibility: project.visibility,
  };
}

/** Whether the fields save as `saved` already is: text is saved trimmed. */
function sameDetails(fields: DetailsFields, saved: DetailsFields): boolean {
  return (
    fields.name.trim() === saved.name &&
    fields.description.trim() === saved.description &&
    fields.visibility === saved.visibility
  );
}

export function ProjectDetailsPanel() {
  const router = useRouter();
  const { project, setProject } = useProject();
  // A read-only world shows its details in disabled fields, without Save,
  // and ignores a kept draft it couldn't save. Deleting the world stays: the
  // API allows it, and it is one way to get back under the plan's limit.
  // A world that is read-only because of the plan can still be shown to fewer
  // people.
  const readOnly = useWorldReadOnly();
  const { isOwner, isAdmin, viewingAs } = useWorldAccess();
  const canHide =
    project.readOnlySince !== null &&
    isAdmin &&
    !viewingAs &&
    project.visibility !== "PRIVATE";
  // Unsaved fields are kept as a draft, so they outlive a reload and the
  // navigation that follows renaming the project.
  const storageKey = draftKey(project.id, "project-details");
  const [restored] = useState(() =>
    readOnly
      ? undefined
      : restoreDraft(storageKey, fieldsFrom(project), sameDetails),
  );
  const [name, setName] = useState(restored?.name ?? project.name);
  const [description, setDescription] = useState(
    restored?.description ?? project.description ?? "",
  );
  const [visibility, setVisibility] = useState<ProjectVisibility>(
    VISIBILITY_OPTIONS.find((o) => o.value === restored?.visibility)?.value ??
      project.visibility,
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A plain setting, saved as soon as it is switched. Turning it off hides
  // pronouns and keeps the stored ones.
  const pronouns = usePlainProjectSetting("usePronouns");

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const dirty = !sameDetails(
    { name, description, visibility },
    fieldsFrom(project),
  );
  useStoredDraft(storageKey, { name, description, visibility }, dirty);
  const [showRestored] = useRestoredDraft(dirty, restored !== undefined);
  useUnsavedChangesGuard(dirty, () => {
    clearDraft(storageKey);
    setName(project.name);
    setDescription(project.description ?? "");
    setVisibility(project.visibility);
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving || !dirty) return;

    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await api<Project>(`/projects/${project.slug}`, {
        method: "PATCH",
        body: JSON.stringify(
          readOnly
            ? { visibility }
            : {
                name: name.trim(),
                description: description.trim(),
                visibility,
              },
        ),
      });
      clearDraft(storageKey);
      setProject(updated);
      setSaved(true);
      if (updated.slug !== project.slug) {
        router.replace(`/projects/${updated.slug}/settings`);
      }
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't update the world.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (deleting || confirmName !== project.name) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api<void>(`/projects/${project.slug}`, { method: "DELETE" });
      clearRecordDrafts([project.id]);
      router.replace("/projects");
    } catch (err) {
      setDeleteError(
        err instanceof ApiError ? err.message : "Couldn't delete the world.",
      );
      setDeleting(false);
    }
  };

  return (
    <section className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">World</h2>
        <p className="text-sm text-muted-foreground">
          Renaming your world changes its web address, so old links stop
          working.
        </p>
      </div>

      <form onSubmit={handleSave} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="project-name">Name</Label>
          <Input
            id="project-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setSaved(false);
            }}
            maxLength={100}
            disabled={readOnly}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="project-description">Description</Label>
          <Textarea
            id="project-description"
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              setSaved(false);
            }}
            placeholder="What is this world about?"
            maxLength={2000}
            disabled={readOnly}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="project-visibility">Visibility</Label>
          <VisibilitySelect
            id="project-visibility"
            value={visibility}
            onChange={(next) => {
              setVisibility(next);
              setSaved(false);
            }}
            className="w-48"
            disabled={readOnly && !canHide}
            atMost={readOnly ? project.visibility : undefined}
          />
          <p className="text-xs text-muted-foreground">
            {
              VISIBILITY_OPTIONS.find((o) => o.value === visibility)
                ?.description
            }
            .
            {project.visibility !== "PRIVATE" && (
              <>
                {" "}
                <Link
                  href={`/worlds/${project.slug}`}
                  className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground"
                >
                  <Globe className="h-3 w-3" />
                  View public wiki
                </Link>
              </>
            )}
          </p>
        </div>
        {showRestored && <RestoredDraftNote />}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {(!readOnly || canHide) && (
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={saving || !dirty || !name.trim()}>
              {saving ? "Saving..." : "Save changes"}
            </Button>
            {saved && !dirty && (
              <span className="text-sm text-muted-foreground">Saved</span>
            )}
          </div>
        )}
      </form>

      <div className="flex items-start gap-3">
        <Switch
          id="project-use-pronouns"
          aria-labelledby="project-use-pronouns-label"
          aria-describedby="project-use-pronouns-hint"
          className="mt-0.5"
          checked={project.usePronouns}
          disabled={readOnly || pronouns.saving}
          onCheckedChange={(checked) => void pronouns.save(checked)}
        />
        <div className="space-y-0.5">
          <Label id="project-use-pronouns-label" htmlFor="project-use-pronouns">
            Use pronouns
          </Label>
          <p
            id="project-use-pronouns-hint"
            className="text-xs text-muted-foreground"
          >
            Give characters a pronouns field.
          </p>
          {pronouns.error && (
            <p role="alert" className="text-sm text-destructive">
              {pronouns.error}
            </p>
          )}
        </div>
      </div>

      {/* Only the owner deletes a world. */}
      {isOwner && (
        <div className="rounded-lg border border-destructive/40 p-4">
          <h3 className="font-medium">Delete world</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            This permanently deletes the world and everything in it.
          </p>
          <Button
            type="button"
            variant="destructive"
            className="mt-3"
            onClick={() => {
              setConfirmName("");
              setDeleteError(null);
              setDeleteOpen(true);
            }}
          >
            Delete world
          </Button>
        </div>
      )}

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {project.name}?</DialogTitle>
            <DialogDescription>
              This cannot be undone. Type the world's name to confirm.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-2">
            <Label htmlFor="confirm-project-name">World name</Label>
            <Input
              id="confirm-project-name"
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              placeholder={project.name}
              autoFocus
            />
            {deleteError && (
              <p className="text-sm text-destructive">{deleteError}</p>
            )}
          </div>
          <DialogFooter className="mt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteOpen(false)}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleDelete}
              disabled={deleting || confirmName !== project.name}
            >
              {deleting ? "Deleting..." : "Delete world"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
