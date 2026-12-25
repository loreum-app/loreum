"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import {
  clearDraft,
  draftKey,
  restoreDraftOf,
  sameValues,
  useRestoredDraft,
  useStoredDraft,
} from "@/lib/drafts";
import { knowledgeToSave } from "@/lib/knowledge";
import { useDialogUnsavedChanges } from "@/lib/unsaved-changes";
import type { Relationship, UpdateRelationshipRequest } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { ArrowLeftRight, ArrowRight, TriangleAlert } from "lucide-react";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import {
  labelsComplete,
  RelationshipFields,
  relationshipBody,
  type RelationshipDraft,
  type RelationshipParty,
} from "@/components/relationships/relationship-fields";
import {
  boundDraft,
  boundsProblem,
  usePeriodTimeline,
} from "@/components/workspace/period-bound-field";

interface EditRelationshipDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  relationship: Relationship | null;
  onUpdated: (relationship: Relationship) => void;
  onDeleted: (id: string) => void;
}

function relationshipDraftKey(relationship: Relationship): string {
  return draftKey(relationship.projectId, relationship.id, "relationship");
}

/** The form's values: the shared fields, and whether the ends are swapped. */
interface EditDraft extends RelationshipDraft {
  /** Left out while they aren't, as in drafts that an earlier version stored. */
  swapEnds?: true;
}

function savedDraft(relationship: Relationship): EditDraft {
  return {
    swapEnds: undefined,
    label: relationship.label,
    targetLabel: relationship.targetLabel ?? "",
    kind: relationship.kind,
    meaning: relationship.meaning,
    description: relationship.description ?? "",
    start: boundDraft(relationship.start),
    end: boundDraft(relationship.end),
    secret: relationship.secret,
    grants: null,
  };
}

export function EditRelationshipDialog({
  open,
  onOpenChange,
  projectSlug,
  relationship,
  onUpdated,
  onDeleted,
}: EditRelationshipDialogProps) {
  const guarded = useDialogUnsavedChanges(open, onOpenChange, () => {
    if (relationship) clearDraft(relationshipDraftKey(relationship));
  });
  return (
    <Dialog open={open} onOpenChange={guarded.onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open && relationship && (
          <RelationshipForm
            key={relationship.id}
            onDirtyChange={guarded.onDirtyChange}
            projectSlug={projectSlug}
            relationship={relationship}
            onUpdated={onUpdated}
            onDeleted={onDeleted}
            close={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * A character's gender for gendered label suggestions; null for other
 * entities, and while or when it can't be loaded, which leaves the
 * suggestions in their neutral words.
 */
function useParty(
  projectSlug: string,
  entity: Relationship["sourceEntity"],
): RelationshipParty {
  const [gender, setGender] = useState<string | null>(null);
  useEffect(() => {
    if (entity.type !== "CHARACTER") return;
    let stale = false;
    api<{ character?: { gender: string | null } | null }>(
      `/projects/${projectSlug}/entities/${entity.slug}`,
    )
      .then((loaded) => {
        if (!stale) setGender(loaded.character?.gender ?? null);
      })
      .catch(() => {
        // Suggestions stay neutral; nothing else depends on the gender.
      });
    return () => {
      stale = true;
    };
  }, [projectSlug, entity.slug, entity.type]);
  return { name: entity.name, type: entity.type, gender };
}

interface FormProps {
  projectSlug: string;
  relationship: Relationship;
  onUpdated: (relationship: Relationship) => void;
  onDeleted: (id: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  close: () => void;
}

// Mounted fresh on each open, so initial state comes straight from props.
function RelationshipForm({
  projectSlug,
  relationship,
  onUpdated,
  onDeleted,
  onDirtyChange,
  close,
}: FormProps) {
  const key = relationshipDraftKey(relationship);
  const saved = savedDraft(relationship);
  const [restored] = useState(() =>
    restoreDraftOf<EditDraft>(key, () => savedDraft(relationship)),
  );
  // A draft that an earlier version stored can lack newer fields.
  const [draft, setDraft] = useState<EditDraft>({ ...saved, ...restored });
  const [submitting, setSubmitting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { events, calendar, mode, loadError } = usePeriodTimeline(projectSlug);
  const [sourceEntity, targetEntity] = draft.swapEnds
    ? [relationship.targetEntity, relationship.sourceEntity]
    : [relationship.sourceEntity, relationship.targetEntity];
  const source = useParty(projectSlug, sourceEntity);
  const target = useParty(projectSlug, targetEntity);

  const dirty = !sameValues(draft, saved);
  useStoredDraft(key, draft, dirty);
  const [showRestored] = useRestoredDraft(dirty, restored !== undefined);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  // Save sends only the fields that differ from the saved relationship, so
  // an end whose event was deleted keeps its marker unless the author
  // changes it. A changed date needs the calendar mode to be sent.
  const { grants, ...fields } = draft;
  const changedFields = (Object.keys(fields) as (keyof typeof fields)[]).filter(
    (field) => !sameValues(draft[field], saved[field]),
  );
  const needsMode = changedFields.some(
    (field) =>
      (field === "start" || field === "end") && draft[field].kind === "date",
  );
  // A date that isn't one shows its problem beside it and blocks saving.
  // An older relationship with only the source's label can't be saved until
  // its other side has one too.
  const canSave =
    labelsComplete(draft) &&
    !submitting &&
    (mode !== null || !needsMode) &&
    boundsProblem([draft.start, draft.end]) === null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    if (!dirty) {
      close();
      return;
    }

    const body = {
      ...relationshipBody(draft, mode ?? "standard"),
      swapEnds: draft.swapEnds,
    };
    const changes: UpdateRelationshipRequest = {
      ...Object.fromEntries(changedFields.map((field) => [field, body[field]])),
      ...knowledgeToSave(grants),
    };
    setSubmitting(true);
    setError(null);
    try {
      const updated = await api<Relationship>(
        `/projects/${projectSlug}/relationships/${relationship.id}`,
        { method: "PATCH", body: JSON.stringify(changes) },
      );
      clearDraft(key);
      onUpdated(updated);
      close();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Failed to save the relationship",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await api(`/projects/${projectSlug}/relationships/${relationship.id}`, {
        method: "DELETE",
      });
      clearDraft(key);
      onDeleted(relationship.id);
      close();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Failed to delete the relationship",
      );
      setSubmitting(false);
    }
  };

  // A membership runs from the character, and swapping would leave the
  // labels on the wrong sides.
  const membershipUnavailable =
    sourceEntity.type === "ORGANIZATION" &&
    targetEntity.type === "CHARACTER" &&
    draft.kind !== "membership"
      ? `A membership runs from the character to the organization. Create it from ${targetEntity.name}'s side to make it a membership.`
      : undefined;

  const pair = (
    <span className="inline-flex items-center gap-1.5">
      {sourceEntity.name}
      {relationship.targetLabel !== null ? (
        <ArrowLeftRight className="h-3 w-3" />
      ) : (
        <ArrowRight className="h-3 w-3" />
      )}
      {targetEntity.name}
    </span>
  );

  if (confirmingDelete) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Delete this relationship?</DialogTitle>
          <DialogDescription>{pair}</DialogDescription>
        </DialogHeader>
        <div className="mt-4 flex gap-3 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <p>
            Both entities stay; only the connection between them is removed. You
            can undo the delete from History.
          </p>
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter className="mt-4">
          <Button
            type="button"
            variant="outline"
            onClick={() => setConfirmingDelete(false)}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={handleDelete}
            disabled={submitting}
          >
            {submitting ? "Deleting..." : "Delete relationship"}
          </Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <form onSubmit={handleSave}>
      <DialogHeader>
        <DialogTitle>Edit relationship</DialogTitle>
        <DialogDescription>{pair}</DialogDescription>
      </DialogHeader>

      <div className="mt-4 space-y-4">
        <RelationshipFields
          projectSlug={projectSlug}
          relationshipId={relationship.id}
          draft={draft}
          onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          source={source}
          target={target}
          events={events}
          mode={mode}
          calendar={calendar}
          membershipUnavailable={membershipUnavailable}
          onSwapEnds={() =>
            setDraft((d) => ({
              ...d,
              swapEnds: d.swapEnds ? undefined : true,
            }))
          }
        />
        {showRestored && <RestoredDraftNote />}
        {loadError && (
          <p role="alert" className="text-sm text-destructive">
            {loadError}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <DialogFooter className="mt-4 sm:justify-between">
        <Button
          type="button"
          variant="ghost"
          className="text-destructive hover:text-destructive"
          onClick={() => setConfirmingDelete(true)}
          disabled={submitting}
        >
          Delete
        </Button>
        <Button type="submit" disabled={!canSave}>
          {submitting ? "Saving..." : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}
