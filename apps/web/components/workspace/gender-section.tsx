"use client";

import { useId, useState } from "react";
import {
  GENDER_SUGGESTIONS,
  PRONOUN_PRESETS,
  genderColumn,
  relabelCandidates,
  suggestedPronouns,
  type RelabelCandidate,
} from "@loreum/references";
import type { RelabelInput } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Label } from "@loreum/ui/label";
import { SignalPanel } from "@/components/signal-panel";
import { SuggestedValuePicker } from "@/components/fields/suggested-value-picker";
import { ApiError } from "@/lib/api";
import { sameValues } from "@/lib/drafts";
import {
  changedMeanwhile,
  isChangedMeanwhile,
  useIsLive,
} from "@/lib/live/live-page";
import { wordsOf } from "@/lib/live/use-meanwhile";
import { SectionEditButton, SectionForm, useSectionEdit } from "./section-edit";
import { SmoothHeight } from "./smooth-height";

/** The API's limit for gender and pronouns. */
const MAX_LENGTH = 60;

const GENDER_OPTIONS = GENDER_SUGGESTIONS.map((g) => ({ value: g, label: g }));
const PRONOUN_OPTIONS = PRONOUN_PRESETS.map((p) => ({ value: p, label: p }));

interface HubRelationship {
  id: string;
  sourceEntityId: string;
  targetEntityId: string;
  label: string;
  targetLabel: string | null;
}

/**
 * The parts of a character's hub the section reads: its gender and pronouns,
 * and its relationships with the other entity's name, for the relabel offer.
 */
export interface GenderSectionEntity {
  id: string;
  name: string;
  character: { gender: string | null; pronouns: string | null } | null;
  sourceRelationships: (HubRelationship & { targetEntity: { name: string } })[];
  targetRelationships: (HubRelationship & { sourceEntity: { name: string } })[];
}

// A type alias, so it fits a caller that takes any JSON object body.
export type GenderSaveBody = {
  /** `pronouns` is sent only while the world uses pronouns. */
  character: { gender: string | null; pronouns?: string | null };
  relabels?: RelabelInput[];
  /** The stored gender the relabels were built from; sent with relabels. */
  relabelsFromGender?: string | null;
};

interface GenderDraft {
  gender: string;
  pronouns: string;
}

/** A relabel as the confirmation lists it. */
interface RelabelRow extends RelabelCandidate {
  key: string;
  otherName: string;
}

function relabelRows(
  entity: GenderSectionEntity,
  newGender: string | null,
): RelabelRow[] {
  const names = new Map<string, string>();
  for (const rel of entity.sourceRelationships) {
    names.set(rel.targetEntityId, rel.targetEntity.name);
  }
  for (const rel of entity.targetRelationships) {
    names.set(rel.sourceEntityId, rel.sourceEntity.name);
  }
  // A relationship with itself is in both lists; each side is offered once.
  const relationships = new Map<string, HubRelationship>();
  for (const rel of [
    ...entity.sourceRelationships,
    ...entity.targetRelationships,
  ]) {
    relationships.set(rel.id, rel);
  }
  return relabelCandidates(
    entity.id,
    entity.character?.gender ?? null,
    newGender,
    [...relationships.values()],
  ).map((candidate) => ({
    ...candidate,
    key: `${candidate.relationshipId}:${candidate.side}`,
    otherName: names.get(candidate.otherEntityId) ?? "",
  }));
}

/** The label a relationship has now on the side a row would relabel. */
function storedLabel(
  entity: GenderSectionEntity,
  row: RelabelRow,
): string | null | undefined {
  const rel = [
    ...entity.sourceRelationships,
    ...entity.targetRelationships,
  ].find((r) => r.id === row.relationshipId);
  if (!rel) return undefined;
  return row.side === "source" ? rel.label : rel.targetLabel;
}

const listFormat = new Intl.ListFormat("en", {
  style: "long",
  type: "conjunction",
});

/**
 * The dialog's note after the API refused the list as out of date and the
 * dialog loaded the character again: what changed, then what the reloaded
 * list holds.
 */
function staleListMessage(
  rows: readonly RelabelRow[],
  fromGender: string | null,
  fresh: GenderSectionEntity,
  freshRows: readonly RelabelRow[],
): string {
  const freshGender = fresh.character?.gender ?? null;
  let what: string;
  if (freshGender !== fromGender) {
    what =
      freshGender === null
        ? `${fresh.name}'s gender was cleared since this list was made.`
        : `${fresh.name}'s gender changed to "${freshGender}" since this list was made.`;
  } else {
    const changed = rows
      .filter((row) => storedLabel(fresh, row) !== row.from)
      .map((row) => `"${row.from} ${row.otherName}"`);
    what =
      changed.length > 0
        ? `${listFormat.format(changed)} changed since this list was made.`
        : "A relationship in this list changed since it was made.";
  }
  return freshRows.length > 0
    ? `${what} The list below has been updated.`
    : `${what} No labels need to change now. Save keeps the gender change.`;
}

/** The confirmation open over the form, and the save that waits on it. */
interface Confirmation {
  draft: GenderDraft;
  /** The stored values that the draft was merged with. */
  over: GenderDraft;
  /** The stored gender the rows were built from. */
  fromGender: string | null;
  rows: RelabelRow[];
  checked: Set<string>;
  error: string | null;
  submitting: boolean;
  /** Settles the form's save: true once saved, false when the author goes back. */
  settle: (saved: boolean) => void;
  /** Gives a refusal to the form, which merges what changed and asks again. */
  refuse: (error: ApiError) => void;
}

/**
 * A character's gender and, while the world uses pronouns, their pronouns, in
 * the record's rail. A change of gender that moves the character to another
 * column of relationship words (male, female, or neutral) first lists the
 * relationship labels on the character's side that use the old words, and
 * saves the checked ones with the gender in one request.
 */
export function GenderSection({
  entity,
  usePronouns,
  draftKey,
  onSave,
  reload,
}: {
  entity: GenderSectionEntity;
  usePronouns: boolean;
  /** From sectionDraftKey. */
  draftKey: string;
  /** Rejects with the ApiError when the save fails. */
  onSave: (body: GenderSaveBody) => Promise<void>;
  /** Loads the character again, after a relationship changed elsewhere. */
  reload: () => Promise<GenderSectionEntity>;
}) {
  const id = useId();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  const bodyFor = (
    draft: GenderDraft,
    relabels: RelabelInput[],
    fromGender: string | null,
  ): GenderSaveBody => ({
    character: {
      gender: draft.gender.trim() || null,
      ...(usePronouns && { pronouns: draft.pronouns.trim() || null }),
    },
    ...(relabels.length > 0 && { relabels, relabelsFromGender: fromGender }),
  });

  const live = useIsLive();
  const stored: GenderDraft = {
    gender: entity.character?.gender ?? "",
    pronouns: entity.character?.pronouns ?? "",
  };
  const section = useSectionEdit<GenderDraft>({
    draftKey,
    initial: stored,
    meanwhile: wordsOf({ gender: "Gender", pronouns: "Pronouns" }),
    onSave: async (draft) => {
      const newGender = draft.gender.trim() || null;
      const rows =
        genderColumn(entity.character?.gender) === genderColumn(newGender)
          ? []
          : relabelRows(entity, newGender);
      if (rows.length === 0) {
        await onSave(bodyFor(draft, [], null));
        return;
      }
      return new Promise<false | void>((resolve, reject) => {
        setConfirmation({
          draft,
          over: stored,
          fromGender: entity.character?.gender ?? null,
          rows,
          checked: new Set(rows.map((row) => row.key)),
          error: null,
          submitting: false,
          settle: (saved) => resolve(saved ? undefined : false),
          refuse: reject,
        });
      });
    },
  });

  const back = () => {
    if (!confirmation || confirmation.submitting) return;
    confirmation.settle(false);
    setConfirmation(null);
  };

  const toggle = (key: string, on: boolean) =>
    setConfirmation((current) => {
      if (!current) return current;
      const checked = new Set(current.checked);
      if (on) checked.add(key);
      else checked.delete(key);
      return { ...current, checked };
    });

  const confirm = async () => {
    if (!confirmation || confirmation.submitting) return;
    const { draft, over, fromGender, rows, checked, settle, refuse } =
      confirmation;
    // The page went on loading behind the dialog. The save would count as made
    // over what it shows now, so the form merges with that first.
    if (live && !sameValues(over, stored)) {
      refuse(changedMeanwhile());
      setConfirmation(null);
      return;
    }
    setConfirmation({ ...confirmation, submitting: true, error: null });
    const relabels = rows
      .filter((row) => checked.has(row.key))
      .map(({ relationshipId, side, from, to }) => ({
        relationshipId,
        side,
        from,
        to,
      }));
    try {
      await onSave(bodyFor(draft, relabels, fromGender));
      settle(true);
      setConfirmation(null);
    } catch (err) {
      if (isChangedMeanwhile(err)) {
        refuse(err);
        setConfirmation(null);
        return;
      }
      const message =
        err instanceof ApiError ? err.message : "Couldn't save. Try again.";
      if (!(err instanceof ApiError && err.status === 409)) {
        setConfirmation(
          (c) => c && { ...c, submitting: false, error: message },
        );
        return;
      }
      // The gender or a relationship changed since the list was built:
      // list it again from what is stored now, all checked, under a note
      // naming the change.
      try {
        const fresh = await reload();
        const freshGender = fresh.character?.gender ?? null;
        const newGender = draft.gender.trim() || null;
        const freshRows =
          genderColumn(freshGender) === genderColumn(newGender)
            ? []
            : relabelRows(fresh, newGender);
        setConfirmation(
          (c) =>
            c && {
              ...c,
              fromGender: freshGender,
              rows: freshRows,
              checked: new Set(freshRows.map((row) => row.key)),
              submitting: false,
              error: staleListMessage(rows, fromGender, fresh, freshRows),
            },
        );
      } catch (reloadErr) {
        setConfirmation(
          (c) =>
            c && {
              ...c,
              submitting: false,
              error:
                reloadErr instanceof ApiError
                  ? `${message} ${reloadErr.message}`
                  : `${message} The list couldn't be reloaded.`,
            },
        );
      }
    }
  };

  const title = usePronouns ? "Gender and pronouns" : "Gender";
  const gender = entity.character?.gender ?? null;
  const pronouns = usePronouns ? (entity.character?.pronouns ?? null) : null;
  const suggestion =
    usePronouns && section.values.pronouns.trim() === ""
      ? suggestedPronouns(section.values.gender)
      : null;
  const row = "flex items-baseline justify-between gap-4 px-4 py-2.5";

  return (
    <SignalPanel
      label={title}
      action={
        <SectionEditButton section={section} label={title.toLowerCase()} />
      }
    >
      <SmoothHeight view={section.editing}>
        {section.editing ? (
          <SectionForm section={section} footerClassName="-mt-1 px-4 pb-4">
            <div className="space-y-3 p-4">
              <div className="space-y-1">
                <Label htmlFor={`${id}-gender`}>Gender</Label>
                <SuggestedValuePicker
                  id={`${id}-gender`}
                  label="Gender"
                  options={GENDER_OPTIONS}
                  value={section.values.gender}
                  onValueChange={(value) =>
                    section.setValues((current) => ({
                      ...current,
                      gender: value,
                    }))
                  }
                  maxLength={MAX_LENGTH}
                  typeAhead
                />
              </div>
              {usePronouns && (
                <div className="space-y-1">
                  <Label htmlFor={`${id}-pronouns`}>Pronouns</Label>
                  <SuggestedValuePicker
                    id={`${id}-pronouns`}
                    label="Pronouns"
                    options={PRONOUN_OPTIONS}
                    value={section.values.pronouns}
                    onValueChange={(value) =>
                      section.setValues((current) => ({
                        ...current,
                        pronouns: value,
                      }))
                    }
                    placeholder="Choose or type pronouns"
                    searchPlaceholder="Search or type pronouns..."
                    maxLength={MAX_LENGTH}
                    typeAhead
                    describedBy={suggestion ? `${id}-suggestion` : undefined}
                  />
                  {suggestion && (
                    <div className="flex items-center justify-between gap-2">
                      <p
                        id={`${id}-suggestion`}
                        className="text-xs text-muted-foreground"
                      >
                        Suggested pronouns: {suggestion}
                      </p>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Use ${suggestion}`}
                        onClick={() =>
                          section.setValues((current) => ({
                            ...current,
                            pronouns: suggestion,
                          }))
                        }
                      >
                        Use
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </SectionForm>
        ) : gender || pronouns ? (
          <dl className="divide-y text-sm">
            {gender && (
              <div className={row}>
                <dt className="text-muted-foreground">Gender</dt>
                <dd className="text-right font-medium">{gender}</dd>
              </div>
            )}
            {pronouns && (
              <div className={row}>
                <dt className="text-muted-foreground">Pronouns</dt>
                <dd className="text-right font-medium">{pronouns}</dd>
              </div>
            )}
          </dl>
        ) : (
          <p className="p-4 text-sm text-muted-foreground">
            {usePronouns ? "No gender or pronouns yet." : "No gender yet."}
          </p>
        )}
      </SmoothHeight>

      <Dialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open) back();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change relationship labels?</DialogTitle>
            <DialogDescription>
              These labels on {entity.name}&apos;s side of their relationships
              use words for the old gender. The checked ones change when the
              gender is saved, and the others stay as they are.
            </DialogDescription>
          </DialogHeader>
          {confirmation?.error && (
            <p role="alert" className="text-sm text-destructive">
              {confirmation.error}
            </p>
          )}
          {/* An empty list follows only a reload, whose note says so. */}
          {confirmation && confirmation.rows.length > 0 && (
            <ul className="space-y-2">
              {confirmation.rows.map((relabel) => (
                <li key={relabel.key}>
                  <label className="flex items-start gap-2 text-sm">
                    <Checkbox
                      className="mt-0.5"
                      checked={confirmation.checked.has(relabel.key)}
                      onCheckedChange={(on) => toggle(relabel.key, on)}
                    />
                    <span>
                      {relabel.from} {relabel.otherName} → {relabel.to}{" "}
                      {relabel.otherName}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={back}
              disabled={confirmation?.submitting}
            >
              Back
            </Button>
            <Button
              onClick={() => void confirm()}
              disabled={confirmation?.submitting}
            >
              {confirmation?.submitting ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SignalPanel>
  );
}
