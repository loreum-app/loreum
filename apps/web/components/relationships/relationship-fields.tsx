"use client";

import { useId, useState } from "react";
import { RELATIONSHIP_MEANINGS } from "@loreum/types";
import {
  familyFromLabels,
  familyLabels,
  familyMeaning,
  hasFamilyWord,
  LABEL_PAIRS,
  meaningText,
  sameLabel,
  suggestLabels,
} from "@loreum/references";
import type {
  CreateRelationshipRequest,
  RelationshipFamily,
  RelationshipKind,
  RelationshipMeaning,
  TimelineEvent,
} from "@loreum/types";
import { ArrowLeftRight } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Combobox, type ComboboxOption } from "@loreum/ui/combobox";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { Switch } from "@loreum/ui/switch";
import { Textarea } from "@loreum/ui/textarea";
import type { ChartCalendar } from "@/lib/timeline-chart/calendar";
import { FAMILY_CHOICES, FAMILY_ITEMS } from "@/lib/family-tree/words";
import { cn } from "@/lib/utils";
import type { TimelineMode } from "@/lib/timeline-dates";
import {
  BoundField,
  boundInput,
  type BoundDraft,
} from "@/components/workspace/period-bound-field";
import { WhoKnows } from "@/components/knowledge/who-knows";
import { knowledgeToSave, type KnowledgeDraft } from "@/lib/knowledge";
import { MEANING_LABELS } from "@/lib/relationship-meaning";

/** A relationship's editable fields as the create and edit dialogs hold them. */
export interface RelationshipDraft extends KnowledgeDraft {
  label: string;
  targetLabel: string;
  kind: RelationshipKind;
  /** What the chart shows the relationship as; null when it isn't in it. */
  meaning: RelationshipMeaning | null;
  /** Null leaves what it means for the family tree to the labels. */
  family: RelationshipFamily | null;
  description: string;
  start: BoundDraft;
  end: BoundDraft;
}

/** One end of the relationship, as the fields need it for suggestions. */
export interface RelationshipParty {
  name: string;
  /** The entity type, such as CHARACTER or ORGANIZATION. */
  type: string;
  /** A character's gender; null for other entities or when unset. */
  gender: string | null;
}

/** The labels a membership pre-fills, read from the character's side. */
const MEMBER_LABEL = "Member of";
const HAS_MEMBER_LABEL = "Has member";

/** The meaning choice's value for a relationship that has none. */
const NO_MEANING = "none";

/** Every word of the pair table, once each, in table order. */
const LABEL_WORDS: readonly string[] = [
  ...new Set(
    LABEL_PAIRS.flatMap((pair) => [
      ...Object.values(pair.source),
      ...Object.values(pair.target),
    ]),
  ),
];

/** The meaning a label is the built-in word for, if any. */
const meaningOfLabel = (label: string): RelationshipMeaning | null =>
  RELATIONSHIP_MEANINGS.find((meaning) =>
    sameLabel(MEANING_LABELS[meaning].label, label),
  ) ?? null;

/** The longest label the API takes. */
const MAX_LABEL_LENGTH = 100;

/**
 * The suggestions for a label field. A label the author wrote themselves is
 * listed too, so the field can show it.
 */
function labelOptions(current: string): ComboboxOption[] {
  const words =
    current.trim() !== "" && !LABEL_WORDS.includes(current)
      ? [current, ...LABEL_WORDS]
      : LABEL_WORDS;
  return words.map((word) => ({ value: word, label: word }));
}

/**
 * The calendar the period fields use: the world's, or, for a caller that
 * passes only the mode, that mode without before-zero labels.
 */
function periodCalendar(
  calendar: ChartCalendar | null | undefined,
  mode: TimelineMode | null,
): ChartCalendar | null {
  if (calendar) return calendar;
  if (!mode) return null;
  return {
    mode,
    labels: {
      timelineLabelPrefix: null,
      timelineLabelSuffix: null,
      timelineBeforeZeroPrefix: null,
      timelineBeforeZeroSuffix: null,
      timelineZeroSide: "after",
    },
  };
}

/** Whether the two entities can be a membership's ends, in either order. */
export function canBeMembership(
  source: Pick<RelationshipParty, "type"> | null,
  target: Pick<RelationshipParty, "type"> | null,
): boolean {
  if (!source || !target) return false;
  const types = [source.type, target.type].sort().join(" ");
  return types === "CHARACTER ORGANIZATION";
}

/** Whether a relationship between the two can be in the family tree. */
export function canBeFamily(
  source: Pick<RelationshipParty, "type"> | null,
  target: Pick<RelationshipParty, "type"> | null,
): boolean {
  return source?.type === "CHARACTER" && target?.type === "CHARACTER";
}

/**
 * Whether the draft has a label on each side, which every relationship the
 * dialogs save needs.
 */
export function labelsComplete(draft: RelationshipDraft): boolean {
  return draft.label.trim() !== "" && draft.targetLabel.trim() !== "";
}

/**
 * The draft as the create and update endpoints take it. An empty description
 * clears it.
 */
export function relationshipBody(
  draft: RelationshipDraft,
  mode: TimelineMode,
): Pick<
  CreateRelationshipRequest,
  | "label"
  | "targetLabel"
  | "kind"
  | "meaning"
  | "family"
  | "description"
  | "start"
  | "end"
  | "secret"
  | "knowledge"
> {
  return {
    label: draft.label.trim(),
    targetLabel: draft.targetLabel.trim(),
    kind: draft.kind,
    meaning: draft.meaning,
    // A draft stored before this field existed lacks it.
    family: draft.family ?? null,
    description: draft.description.trim() || null,
    start: boundInput(draft.start, mode),
    end: boundInput(draft.end, mode),
    secret: draft.secret,
    ...knowledgeToSave(draft.grants),
  };
}

/**
 * The fields both relationship dialogs share: each side's label, the
 * membership switch, the period, the description, and who knows it.
 *
 * Each label is chosen in a combobox that suggests the pair table's words
 * and takes any typed text with its "Use" row. When the author commits a
 * label of a known pair, the other side's label is pre-filled with the pair's
 * word for the target's gender, in view before anything is saved. A label
 * picked from the suggestions also becomes the word for the source's gender;
 * a typed one keeps the author's spelling. The pre-fill is plain text, and it
 * changes only while the other side's label is empty or still holds what the
 * fields wrote there, so a label the author chose there is kept.
 *
 * Between two characters, "In the family tree" shows what the source is to the
 * target there. The built-in labels already say it, so choosing another
 * meaning changes them when the labels are empty or built in. The choice is
 * stored only beside labels the author wrote.
 *
 * "Same label both ways" hides the other side's field and writes the label
 * to both sides. It starts checked when the two labels match, and the fields
 * check it when a pre-fill gives both sides the same word ("Married to").
 *
 * "Needs" and "Strong against" also set what the chart shows.
 */
export function RelationshipFields({
  projectSlug,
  relationshipId,
  draft,
  onChange,
  source,
  target,
  events,
  mode,
  calendar,
  membershipUnavailable,
  onSwapEnds,
}: {
  projectSlug: string;
  /** Null for a new relationship. */
  relationshipId: string | null;
  draft: RelationshipDraft;
  onChange: (patch: Partial<RelationshipDraft>) => void;
  source: RelationshipParty | null;
  target: RelationshipParty | null;
  events: TimelineEvent[];
  mode: TimelineMode | null;
  /** The world's calendar, so period dates read as the world writes them. */
  calendar?: ChartCalendar | null;
  /**
   * Why this relationship can't become a membership. When set, the switch is
   * disabled and this text is its hint.
   */
  membershipUnavailable?: string;
  /** Swaps the source and the target, where the dialog has no fields for them. */
  onSwapEnds?: () => void;
}) {
  const id = useId();
  const [sameBothWays, setSameBothWays] = useState(
    () =>
      draft.label.trim() !== "" && sameLabel(draft.label, draft.targetLabel),
  );
  // Whether the other side's label holds what these fields wrote there (a
  // pre-fill or the label written both ways) and not text the author chose.
  const [targetWritten, setTargetWritten] = useState(sameBothWays);

  // Whether the meaning came with a label and not from the author's choice of
  // it, so another suggested label takes it away again.
  const [meaningFromLabel, setMeaningFromLabel] = useState(false);

  const sourceGender = source?.gender ?? null;
  const targetGender = target?.gender ?? null;
  const targetFollows = draft.targetLabel.trim() === "" || targetWritten;

  /** The change of meaning that comes with a label. */
  const meaningWith = (
    label: string,
    picked: boolean,
  ): Pick<Partial<RelationshipDraft>, "meaning"> => {
    if (draft.kind === "membership") return {};
    const meaning = meaningOfLabel(label);
    if (meaning) {
      if (meaning !== draft.meaning) setMeaningFromLabel(true);
      return { meaning };
    }
    if (!picked || !meaningFromLabel) return {};
    setMeaningFromLabel(false);
    return { meaning: null };
  };

  const commitLabel = (label: string, picked: boolean) => {
    const meaning = meaningWith(label, picked);
    if (sameBothWays) {
      onChange({ label, targetLabel: label, ...meaning });
      return;
    }
    const suggestion = suggestLabels(label, sourceGender, targetGender);
    if (!suggestion) {
      onChange({ label, ...meaning });
      return;
    }
    const sourceLabel = picked ? suggestion.label : label;
    if (!targetFollows) {
      onChange({ label: sourceLabel, ...meaning });
      return;
    }
    setTargetWritten(true);
    const same = sameLabel(suggestion.label, suggestion.targetLabel);
    if (same) setSameBothWays(true);
    onChange({
      label: sourceLabel,
      targetLabel: same ? sourceLabel : suggestion.targetLabel,
      ...meaning,
    });
  };

  const commitTargetLabel = (targetLabel: string) => {
    setTargetWritten(false);
    onChange({ targetLabel });
  };

  // Unchecking keeps the label on the other side, or pre-fills the pair's
  // word for it, for the author to edit.
  const changeSameBothWays = (on: boolean) => {
    setSameBothWays(on);
    setTargetWritten(true);
    if (on) {
      onChange({ targetLabel: draft.label });
      return;
    }
    const suggestion = suggestLabels(draft.label, sourceGender, targetGender);
    if (suggestion) onChange({ targetLabel: suggestion.targetLabel });
  };

  const setMembership = (on: boolean) => {
    if (!on) {
      onChange({ kind: "general" });
      return;
    }
    if (draft.label.trim() !== "") {
      onChange({ kind: "membership", meaning: null });
      return;
    }
    // Read from the source's side: an organization source has members.
    const fromOrganization = source?.type === "ORGANIZATION";
    setTargetWritten(true);
    setSameBothWays(false);
    onChange({
      kind: "membership",
      meaning: null,
      label: fromOrganization ? HAS_MEMBER_LABEL : MEMBER_LABEL,
      targetLabel: fromOrganization ? MEMBER_LABEL : HAS_MEMBER_LABEL,
    });
  };

  /**
   * Sets what the chart shows. The labels follow while they are empty or
   * still the words another choice wrote.
   */
  const setMeaning = (meaning: RelationshipMeaning | null) => {
    setMeaningFromLabel(false);
    const written = draft.meaning && MEANING_LABELS[draft.meaning];
    const untouched =
      (draft.label.trim() === "" && draft.targetLabel.trim() === "") ||
      (written !== null &&
        sameLabel(draft.label, written.label) &&
        sameLabel(draft.targetLabel, written.targetLabel));
    if (!meaning || !untouched) {
      onChange({ meaning });
      return;
    }
    setTargetWritten(true);
    setSameBothWays(false);
    onChange({ meaning, ...MEANING_LABELS[meaning] });
  };

  const showFamily = canBeFamily(source, target) && draft.kind === "general";
  const labels = {
    label: draft.label,
    // Until the other side has a label, the first one says what it is.
    targetLabel: draft.targetLabel.trim() === "" ? null : draft.targetLabel,
  };
  const family = familyMeaning({ ...labels, family: draft.family ?? null });
  const disagreeing =
    !draft.family && hasFamilyWord(labels) && familyFromLabels(labels) === null;

  const chooseFamily = (chosen: RelationshipFamily) => {
    if (chosen === (familyFromLabels(labels) ?? "none") && !disagreeing) {
      onChange({ family: null });
      return;
    }
    const ownLabels = [draft.label, draft.targetLabel].some(
      (label) =>
        label.trim() !== "" && !hasFamilyWord({ label, targetLabel: null }),
    );
    const builtIn =
      chosen === "none" || ownLabels
        ? null
        : familyLabels(chosen, sourceGender, targetGender);
    if (builtIn === null) {
      onChange({ family: chosen });
      return;
    }
    setTargetWritten(true);
    setSameBothWays(sameLabel(builtIn.label, builtIn.targetLabel));
    onChange({ family: null, ...builtIn });
  };

  const between =
    source && target
      ? sameBothWays
        ? `How ${source.name} and ${target.name} relate to each other.`
        : `How ${source.name} relates to ${target.name}.`
      : null;
  const back =
    source && target ? `How ${target.name} relates to ${source.name}.` : null;
  const targetMissing = draft.targetLabel.trim() === "";
  const targetHint = [back, targetMissing ? "Required." : null]
    .filter((part) => part !== null)
    .join(" ");
  const showMembership =
    canBeMembership(source, target) || draft.kind === "membership";
  const showMeaning =
    draft.kind !== "membership" &&
    (draft.meaning !== null ||
      source?.type === "ITEM" ||
      target?.type === "ITEM");
  const meaningItems = {
    [NO_MEANING]: "Not in the chart",
    ...Object.fromEntries(
      RELATIONSHIP_MEANINGS.map((meaning) => [
        meaning,
        meaningText(
          meaning,
          source?.name ?? "Source",
          target?.name ?? "target",
        ),
      ]),
    ),
  };
  const fieldCalendar = periodCalendar(calendar, mode);

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={`${id}-label`}>Label</Label>
        <Combobox
          id={`${id}-label`}
          options={labelOptions(draft.label)}
          value={draft.label}
          onValueChange={(label) =>
            label === ""
              ? onChange(
                  sameBothWays ? { label, targetLabel: label } : { label },
                )
              : commitLabel(label, LABEL_WORDS.includes(label))
          }
          onCreate={(label) => commitLabel(label, false)}
          createLabel="Use"
          createNeedsQuery
          createOnEnter
          aria-describedby={between ? `${id}-label-hint` : undefined}
          searchFromValue
          maxLength={MAX_LABEL_LENGTH}
          placeholder="Father of, Mentor of, Allied with..."
          searchPlaceholder="Search or type a label..."
          emptyMessage="No suggestion matches."
          clearLabel="Clear label"
        />
        {between && (
          <p id={`${id}-label-hint`} className="text-xs text-muted-foreground">
            {between}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Checkbox
          id={`${id}-same-both-ways`}
          checked={sameBothWays}
          onCheckedChange={changeSameBothWays}
        />
        <Label htmlFor={`${id}-same-both-ways`} className="font-normal">
          Same label both ways
        </Label>
      </div>
      {!sameBothWays && (
        <div className="space-y-2">
          <Label htmlFor={`${id}-target-label`}>Other side&apos;s label</Label>
          <Combobox
            id={`${id}-target-label`}
            options={labelOptions(draft.targetLabel)}
            value={draft.targetLabel}
            onValueChange={commitTargetLabel}
            onCreate={commitTargetLabel}
            createLabel="Use"
            createNeedsQuery
            createOnEnter
            aria-describedby={
              targetHint ? `${id}-target-label-hint` : undefined
            }
            searchFromValue
            maxLength={MAX_LABEL_LENGTH}
            placeholder="Son of, Mentored by, Allied with..."
            searchPlaceholder="Search or type a label..."
            emptyMessage="No suggestion matches."
            clearLabel="Clear label"
          />
          {targetHint && (
            <p
              id={`${id}-target-label-hint`}
              className={cn(
                "text-xs",
                targetMissing ? "text-signal-text" : "text-muted-foreground",
              )}
            >
              {targetHint}
            </p>
          )}
        </div>
      )}
      {showFamily && source && target && (
        <div className="space-y-2">
          <Label htmlFor={`${id}-family`}>In the family tree</Label>
          <Select<RelationshipFamily>
            items={FAMILY_ITEMS}
            value={family ?? "none"}
            onValueChange={(value) => value && chooseFamily(value)}
          >
            <SelectTrigger
              id={`${id}-family`}
              className="w-full"
              aria-describedby={`${id}-family-hint`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FAMILY_CHOICES.map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p id={`${id}-family-hint`} className="text-xs text-muted-foreground">
            {disagreeing
              ? "The two labels name different kinds of family, so the tree leaves this out until you choose. "
              : `What ${source.name} is to ${target.name}. `}
            Everyone who can see this relationship can see this too.
          </p>
        </div>
      )}
      {showMembership && (
        <div className="flex items-start gap-3">
          <Switch
            id={`${id}-membership`}
            aria-labelledby={`${id}-membership-label`}
            aria-describedby={`${id}-membership-hint`}
            className="mt-0.5"
            checked={draft.kind === "membership"}
            disabled={membershipUnavailable !== undefined}
            onCheckedChange={setMembership}
          />
          <div className="space-y-0.5">
            <Label id={`${id}-membership-label`} htmlFor={`${id}-membership`}>
              Membership
            </Label>
            <p
              id={`${id}-membership-hint`}
              className="text-xs text-muted-foreground"
            >
              {membershipUnavailable ??
                "The character belongs to the organization. Memberships of the same pair can't overlap."}
            </p>
          </div>
        </div>
      )}
      {showMeaning && (
        <div className="space-y-2">
          <Label htmlFor={`${id}-meaning`}>In the chart</Label>
          <Select
            items={meaningItems}
            value={draft.meaning ?? NO_MEANING}
            onValueChange={(value) =>
              setMeaning(
                RELATIONSHIP_MEANINGS.find((meaning) => meaning === value) ??
                  null,
              )
            }
          >
            <SelectTrigger
              id={`${id}-meaning`}
              className="w-full"
              aria-describedby={`${id}-meaning-hint`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(meaningItems).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p
            id={`${id}-meaning-hint`}
            className="text-xs text-muted-foreground"
          >
            The chart and the game data use this, and not the labels.
          </p>
          {onSwapEnds && draft.meaning !== null && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onSwapEnds}
            >
              <ArrowLeftRight />
              Swap direction
            </Button>
          )}
        </div>
      )}
      {/* One bound per row, so an event's name or a date and its side of
          zero fit beside the bound's kind. */}
      <div className="grid gap-3">
        <BoundField
          id={`${id}-start`}
          label="From"
          bound={draft.start}
          events={events}
          calendar={fieldCalendar}
          onChange={(start) => onChange({ start })}
        />
        <BoundField
          id={`${id}-end`}
          label="Until"
          bound={draft.end}
          events={events}
          calendar={fieldCalendar}
          onChange={(end) => onChange({ end })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-description`}>Description</Label>
        <Textarea
          id={`${id}-description`}
          value={draft.description}
          onChange={(e) => onChange({ description: e.target.value })}
          placeholder="Why this relationship exists, how it works..."
          rows={3}
        />
      </div>
      <WhoKnows
        id={`${id}-secret`}
        projectSlug={projectSlug}
        kind="relationship"
        recordId={relationshipId}
        value={draft}
        onChange={({ secret, grants }) => onChange({ secret, grants })}
      />
    </div>
  );
}
