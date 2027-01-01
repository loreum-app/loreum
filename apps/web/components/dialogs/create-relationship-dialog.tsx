"use client";

import { useEffect, useState } from "react";
import {
  familyFromLabels,
  familyLabels,
  type FamilyMeaning,
  familyMeaning,
} from "@loreum/references";
import { api, ApiError, apiWithHistoryEntry } from "@/lib/api";
import {
  clearDraft,
  draftKey,
  restoreDraftOf,
  sameValues,
  useRestoredDraft,
  useStoredDraft,
} from "@/lib/drafts";
import { entityTypeLabel } from "@/lib/entity-label";
import { MEANING_WORDS } from "@/lib/family-tree/words";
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
import { Combobox } from "@loreum/ui/combobox";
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
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import {
  RelationshipFields,
  canBeFamily,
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

/** Asks for a relative of someone: who it is, with the labels filled in. */
export interface RelativeRequest {
  person: { slug: string; name: string };
  /** What the relative is to the person. */
  meaning: Extract<FamilyMeaning, "parent" | "child" | "partner" | "sibling">;
}

interface CreateRelationshipDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  /** `historyEntryId` is the entry in the world's history to undo it with. */
  onCreated: (
    relationship: Relationship,
    historyEntryId: string | null,
  ) => void;
  initialSourceSlug?: string;
  initialTargetSlug?: string;
  /** Opens as a membership with its labels pre-filled. */
  initialKind?: RelationshipKind;
  /** Opens with this meaning and its labels, for a line of a skill or tech tree. */
  initialMeaning?: RelationshipMeaning;
  /** Opens for a relative of this person, instead of any two entities. */
  relative?: RelativeRequest;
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
  relative: RelativeRequest | undefined,
): CreateForm {
  const labels =
    kind === "membership"
      ? { label: "Member of", targetLabel: "Has member" }
      : relative
        ? familyLabels(relative.meaning, null, null)
        : meaning
          ? MEANING_LABELS[meaning]
          : null;
  return {
    sourceSlug: sourceSlug ?? "",
    targetSlug: relative?.person.slug ?? targetSlug ?? "",
    draft: {
      label: labels?.label ?? "",
      targetLabel: labels?.targetLabel ?? "",
      kind: kind ?? "general",
      meaning: meaning ?? null,
      family: null,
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

/**
 * The form with its built-in family labels in the words for each side's
 * gender. Labels the author changed to something else stay.
 */
function withGenderedLabels(
  form: CreateForm,
  relative: RelativeRequest | undefined,
  genderOf: (slug: string) => string | null,
): CreateForm {
  if (!relative) return form;
  const meaning = familyFromLabels(form.draft);
  const labels =
    meaning &&
    familyLabels(meaning, genderOf(form.sourceSlug), genderOf(form.targetSlug));
  return labels ? { ...form, draft: { ...form.draft, ...labels } } : form;
}

/**
 * A relative's draft with labels the author changed. While the labels say
 * what the relative is, nothing is stored beside them. With the author's own
 * words, the meaning asked for is stored, unless they made it "Not family".
 */
function withMeaningKept(
  before: RelationshipDraft,
  after: RelationshipDraft,
  requested: RelativeRequest["meaning"],
): RelationshipDraft {
  const labelsOf = ({ label, targetLabel }: RelationshipDraft) => ({
    label,
    targetLabel: targetLabel.trim() === "" ? null : targetLabel,
  });
  if (familyFromLabels(labelsOf(after)) !== null) {
    return { ...after, family: null };
  }
  const meaning = familyMeaning({ ...labelsOf(before), family: before.family });
  return {
    ...after,
    family: before.family ?? (meaning === null ? null : requested),
  };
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
  relative,
}: CreateRelationshipDialogProps) {
  const { project } = useProject();
  const key = draftKey(
    project.id,
    relative ? `new-${relative.meaning}` : "new-relationship",
    "relationship",
  );
  const guarded = useDialogUnsavedChanges(open, onOpenChange, () =>
    clearDraft(key),
  );
  return (
    <Dialog open={open} onOpenChange={guarded.onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open && (
          <CreateRelationshipForm
            key={[
              initialSourceSlug,
              initialTargetSlug,
              initialKind,
              initialMeaning,
              relative?.person.slug,
              relative?.meaning,
            ].join("/")}
            storageKey={key}
            projectSlug={projectSlug}
            onCreated={onCreated}
            onDirtyChange={guarded.onDirtyChange}
            initialSourceSlug={initialSourceSlug}
            initialTargetSlug={initialTargetSlug}
            initialKind={initialKind}
            initialMeaning={initialMeaning}
            relative={relative}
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
  relative,
}: {
  storageKey: string;
  projectSlug: string;
  onCreated: CreateRelationshipDialogProps["onCreated"];
  onDirtyChange: (dirty: boolean) => void;
  initialSourceSlug?: string;
  initialTargetSlug?: string;
  initialKind?: RelationshipKind;
  initialMeaning?: RelationshipMeaning;
  relative?: RelativeRequest;
}) {
  // The values the form opened with, for the dirty check.
  const [baseline, setBaseline] = useState(() =>
    initialForm(
      initialSourceSlug,
      initialTargetSlug,
      initialKind,
      initialMeaning,
      relative,
    ),
  );
  // A draft for another pair or meaning than the dialog opened with is
  // dropped.
  const [restored] = useState(() =>
    restoreDraftOf<CreateForm>(storageKey, (stored) =>
      (initialSourceSlug && stored.sourceSlug !== initialSourceSlug) ||
      (initialTargetSlug && stored.targetSlug !== initialTargetSlug) ||
      (initialMeaning && storedMeaning(stored) !== initialMeaning) ||
      (relative && stored.targetSlug !== relative.person.slug)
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
  const { openCreate, dialog: createEntityDialog } =
    usePickerCreate(projectSlug);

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
        const genderOf = (slug: string) =>
          loaded.find((e) => e.slug === slug)?.character?.gender ?? null;
        const adjusted = (f: CreateForm) =>
          membershipFromOrganization(f, typeOf)
            ? swapEnds(f)
            : withGenderedLabels(f, relative, genderOf);
        setBaseline(adjusted);
        setForm(adjusted);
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
  }, [projectSlug, relative]);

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
      const changed = { ...current.draft, ...patch };
      const keepsMeaning =
        relative !== undefined &&
        patch.family === undefined &&
        (patch.label !== undefined || patch.targetLabel !== undefined);
      const next = {
        ...current,
        draft: keepsMeaning
          ? withMeaningKept(current.draft, changed, relative.meaning)
          : changed,
      };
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
      const kind =
        next.draft.kind === "membership" && !stillFits
          ? "general"
          : next.draft.kind;
      // Only two characters can be family.
      const family = canBeFamily(party(next.sourceSlug), party(next.targetSlug))
        ? next.draft.family
        : null;
      return { ...next, draft: { ...next.draft, kind, family } };
    });

  const chooseRelative = (entity: Entity | undefined) =>
    setForm((current) =>
      withGenderedLabels(
        { ...current, sourceSlug: entity?.slug ?? "" },
        relative,
        (slug) =>
          (slug === entity?.slug ? entity : entityBySlug(slug))?.character
            ?.gender ?? null,
      ),
    );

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
      const { data, historyEntryId } = await apiWithHistoryEntry<Relationship>(
        `/projects/${projectSlug}/relationships`,
        { method: "POST", body: JSON.stringify(body) },
      );
      clearDraft(storageKey);
      onCreated(data, historyEntryId);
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

  const characters = entities.filter(
    (entity) =>
      entity.type === "CHARACTER" && entity.slug !== relative?.person.slug,
  );
  const word = relative && MEANING_WORDS[relative.meaning];

  const fields = (
    <form onSubmit={handleSubmit}>
      <DialogHeader>
        <DialogTitle>
          {relative
            ? `Add a ${relative.meaning} of ${relative.person.name}`
            : "New relationship"}
        </DialogTitle>
        <DialogDescription>
          {relative
            ? "This adds a relationship between two characters."
            : "Define a connection between two entities"}
        </DialogDescription>
      </DialogHeader>

      <div className="mt-4 space-y-4">
        {relative ? (
          <div className="space-y-2">
            <Label htmlFor="rel-relative">{word}</Label>
            <Combobox
              id="rel-relative"
              options={characters.map((entity) => ({
                value: entity.slug,
                label: entity.name,
              }))}
              value={sourceSlug}
              onValueChange={(slug) => chooseRelative(entityBySlug(slug))}
              onCreate={(name) =>
                openCreate({
                  kind: "entity",
                  entityType: "CHARACTER",
                  name,
                  onCreated: (created) => {
                    setEntities((current) => [...current, created]);
                    chooseRelative(created);
                  },
                })
              }
              createLabel="New character"
              placeholder="Choose a character"
              searchPlaceholder="Search characters..."
              emptyMessage="No character matches."
            />
          </div>
        ) : (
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
        )}
        <RelationshipFields
          // Starts again for another relative, whose labels can differ.
          key={relative ? sourceSlug : undefined}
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

  // Beside the form, so submitting the new character doesn't submit it too.
  return (
    <>
      {fields}
      {createEntityDialog}
    </>
  );
}
