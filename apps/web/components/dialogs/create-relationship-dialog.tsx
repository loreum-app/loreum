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
import { entityTypeLabel } from "@/lib/entity-label";
import { useProject } from "@/lib/project-context";
import { MEANING_LABELS } from "@/lib/relationship-meaning";
import { useDialogUnsavedChanges } from "@/lib/unsaved-changes";
import type {
  CreateRelationshipRequest,
  Relationship,
  RelationshipKind,
  RelationshipMeaning,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import {
  RelationshipFields,
  canBeMembership,
  labelsComplete,
  relationshipBody,
  type RelationshipDraft,
  type RelationshipParty,
} from "@/components/relationships/relationship-fields";
import {
  OPEN,
  boundsProblem,
  usePeriodTimeline,
} from "@/components/workspace/period-bound-field";

interface Entity {
  id: string;
  name: string;
  slug: string;
  type: string;
  summary?: string | null;
  item?: { itemType?: { name: string } | null } | null;
  character?: { gender: string | null } | null;
}

interface CreateRelationshipDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  onCreated: (relationship: Relationship) => void;
  initialSourceSlug?: string;
  initialTargetSlug?: string;
  /** Opens as a membership with its labels pre-filled. */
  initialKind?: RelationshipKind;
  /** Opens with this meaning and its labels, for a line of a skill or tech tree. */
  initialMeaning?: RelationshipMeaning;
}

/** The new relationship as the form holds it, and as its draft is stored. */
interface CreateForm {
  sourceSlug: string;
  targetSlug: string;
  draft: RelationshipDraft;
}

function initialForm(
  sourceSlug: string | undefined,
  targetSlug: string | undefined,
  kind: RelationshipKind | undefined,
  meaning: RelationshipMeaning | undefined,
): CreateForm {
  const labels =
    kind === "membership"
      ? { label: "Member of", targetLabel: "Has member" }
      : meaning
        ? MEANING_LABELS[meaning]
        : { label: "", targetLabel: "" };
  return {
    sourceSlug: sourceSlug ?? "",
    targetSlug: targetSlug ?? "",
    draft: {
      ...labels,
      kind: kind ?? "general",
      meaning: meaning ?? null,
      description: "",
      start: OPEN,
      end: OPEN,
      secret: false,
      grants: null,
    },
  };
}

function swapEnds(form: CreateForm): CreateForm {
  return { ...form, sourceSlug: form.targetSlug, targetSlug: form.sourceSlug };
}

/** The meaning in a stored draft, whose shape isn't checked yet. */
function storedMeaning({ draft }: Record<string, unknown>): unknown {
  return draft && typeof draft === "object" && "meaning" in draft
    ? draft.meaning
    : undefined;
}

/** Whether the form's membership runs from the organization, which the API refuses. */
function membershipFromOrganization(
  form: CreateForm,
  typeOf: (slug: string) => string | undefined,
): boolean {
  return (
    form.draft.kind === "membership" &&
    typeOf(form.sourceSlug) === "ORGANIZATION" &&
    typeOf(form.targetSlug) === "CHARACTER"
  );
}

export function CreateRelationshipDialog({
  open,
  onOpenChange,
  projectSlug,
  onCreated,
  initialSourceSlug,
  initialTargetSlug,
  initialKind,
  initialMeaning,
}: CreateRelationshipDialogProps) {
  const { project } = useProject();
  const key = draftKey(project.id, "new-relationship", "relationship");
  const guarded = useDialogUnsavedChanges(open, onOpenChange, () =>
    clearDraft(key),
  );
  return (
    <Dialog open={open} onOpenChange={guarded.onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open && (
          <CreateRelationshipForm
            key={`${initialSourceSlug}/${initialTargetSlug}/${initialKind}/${initialMeaning}`}
            storageKey={key}
            projectSlug={projectSlug}
            onCreated={onCreated}
            onDirtyChange={guarded.onDirtyChange}
            initialSourceSlug={initialSourceSlug}
            initialTargetSlug={initialTargetSlug}
            initialKind={initialKind}
            initialMeaning={initialMeaning}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

// Mounted fresh on each open, so initial state comes straight from props.
function CreateRelationshipForm({
  storageKey,
  projectSlug,
  onCreated,
  onDirtyChange,
  initialSourceSlug,
  initialTargetSlug,
  initialKind,
  initialMeaning,
}: {
  storageKey: string;
  projectSlug: string;
  onCreated: (relationship: Relationship) => void;
  onDirtyChange: (dirty: boolean) => void;
  initialSourceSlug?: string;
  initialTargetSlug?: string;
  initialKind?: RelationshipKind;
  initialMeaning?: RelationshipMeaning;
}) {
  // The values the form opened with, for the dirty check.
  const [baseline, setBaseline] = useState(() =>
    initialForm(
      initialSourceSlug,
      initialTargetSlug,
      initialKind,
      initialMeaning,
    ),
  );
  // A draft for another pair or meaning than the dialog opened with is
  // dropped.
  const [restored] = useState(() =>
    restoreDraftOf<CreateForm>(storageKey, (stored) =>
      (initialSourceSlug && stored.sourceSlug !== initialSourceSlug) ||
      (initialTargetSlug && stored.targetSlug !== initialTargetSlug) ||
      (initialMeaning && storedMeaning(stored) !== initialMeaning)
        ? undefined
        : baseline,
    ),
  );
  const [form, setForm] = useState<CreateForm>(restored ?? baseline);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [entitiesError, setEntitiesError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { events, calendar, mode, loadError } = usePeriodTimeline(projectSlug);

  useEffect(() => {
    let stale = false;
    api<Entity[]>(`/projects/${projectSlug}/entities`)
      .then((loaded) => {
        if (stale) return;
        setEntities(loaded);
        // A membership opened from the organization's side starts from the
        // character's, as the API requires; its labels are the character's.
        const typeOf = (slug: string) =>
          loaded.find((e) => e.slug === slug)?.type;
        const fromCharacter = (f: CreateForm) =>
          membershipFromOrganization(f, typeOf) ? swapEnds(f) : f;
        setBaseline(fromCharacter);
        setForm(fromCharacter);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setEntitiesError(
          err instanceof ApiError
            ? `Couldn't load the entities: ${err.message}`
            : "Couldn't load the entities",
        );
      });
    return () => {
      stale = true;
    };
  }, [projectSlug]);

  const dirty = !sameValues(form, baseline);
  useStoredDraft(storageKey, form, dirty);
  const [showRestored] = useRestoredDraft(dirty, restored !== undefined);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const entityBySlug = (slug: string) => entities.find((e) => e.slug === slug);
  const party = (slug: string): RelationshipParty | null => {
    const entity = entityBySlug(slug);
    return entity
      ? {
          name: entity.name,
          type: entity.type,
          gender: entity.character?.gender ?? null,
        }
      : null;
  };
  const source = party(form.sourceSlug);
  const target = party(form.targetSlug);

  const changeDraft = (patch: Partial<RelationshipDraft>) =>
    setForm((current) => {
      const next = { ...current, draft: { ...current.draft, ...patch } };
      if (
        patch.kind !== "membership" ||
        !membershipFromOrganization(next, (slug) => entityBySlug(slug)?.type)
      ) {
        return next;
      }
      // The organization was picked as the source: the character becomes the
      // source, and each label moves with its side.
      return {
        ...swapEnds(next),
        draft: {
          ...next.draft,
          label: next.draft.targetLabel,
          targetLabel: next.draft.label,
        },
      };
    });

  const changeEnd = (end: "sourceSlug" | "targetSlug", slug: string) =>
    setForm((current) => {
      const next = { ...current, [end]: slug };
      // A pair that can't be a membership turns the switch off.
      const stillFits = canBeMembership(
        party(next.sourceSlug),
        party(next.targetSlug),
      );
      return next.draft.kind === "membership" && !stillFits
        ? { ...next, draft: { ...next.draft, kind: "general" } }
        : next;
    });

  const { sourceSlug, targetSlug, draft } = form;
  const hasDate = draft.start.kind === "date" || draft.end.kind === "date";
  const canCreate =
    sourceSlug !== "" &&
    targetSlug !== "" &&
    labelsComplete(draft) &&
    !submitting &&
    (mode !== null || !hasDate) &&
    // A date that isn't one shows its problem beside it and blocks creating.
    boundsProblem([draft.start, draft.end]) === null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate) return;

    setSubmitting(true);
    setError(null);
    const body: CreateRelationshipRequest = {
      sourceEntitySlug: sourceSlug,
      targetEntitySlug: targetSlug,
      ...relationshipBody(draft, mode ?? "standard"),
    };
    try {
      const rel = await api<Relationship>(
        `/projects/${projectSlug}/relationships`,
        { method: "POST", body: JSON.stringify(body) },
      );
      clearDraft(storageKey);
      onCreated(rel);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to create relationship",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const entityItems = Object.fromEntries(
    entities.map((e) => [e.slug, `${e.name} (${entityTypeLabel(e)})`]),
  );

  return (
    <form onSubmit={handleSubmit}>
      <DialogHeader>
        <DialogTitle>New relationship</DialogTitle>
        <DialogDescription>
          Define a connection between two entities
        </DialogDescription>
      </DialogHeader>

      <div className="mt-4 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="rel-source">Source entity</Label>
            <Select
              items={entityItems}
              value={sourceSlug}
              onValueChange={(v) => v && changeEnd("sourceSlug", v)}
            >
              <SelectTrigger id="rel-source" className="w-full">
                <SelectValue placeholder="Select source" />
              </SelectTrigger>
              <SelectContent>
                {entities.map((e) => (
                  <SelectItem key={e.slug} value={e.slug}>
                    {entityItems[e.slug]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="rel-target">Target entity</Label>
            <Select
              items={entityItems}
              value={targetSlug}
              onValueChange={(v) => v && changeEnd("targetSlug", v)}
            >
              <SelectTrigger id="rel-target" className="w-full">
                <SelectValue placeholder="Select target" />
              </SelectTrigger>
              <SelectContent>
                {entities.map((e) => (
                  <SelectItem key={e.slug} value={e.slug}>
                    {entityItems[e.slug]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <RelationshipFields
          projectSlug={projectSlug}
          relationshipId={null}
          draft={draft}
          onChange={changeDraft}
          source={source}
          target={target}
          events={events}
          mode={mode}
          calendar={calendar}
        />
        {showRestored && <RestoredDraftNote />}
        {[entitiesError, loadError, error].map(
          (message) =>
            message && (
              <p
                key={message}
                role="alert"
                className="text-sm text-destructive"
              >
                {message}
              </p>
            ),
        )}
      </div>

      <DialogFooter className="mt-4">
        <Button type="submit" disabled={!canCreate}>
          {submitting ? "Creating..." : "Create"}
        </Button>
      </DialogFooter>
    </form>
  );
}
