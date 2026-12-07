"use client";

import { useId, useRef, useState } from "react";
import { LABEL_PAIRS, sameLabel, suggestLabels } from "@loreum/references";
import type {
  CreateRelationshipRequest,
  RelationshipKind,
  TimelineEvent,
} from "@loreum/types";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { Switch } from "@loreum/ui/switch";
import { Textarea } from "@loreum/ui/textarea";
import type { TimelineMode } from "@/lib/timeline-dates";
import {
  BoundField,
  boundInput,
  type BoundDraft,
} from "@/components/workspace/period-bound-field";

/** A relationship's editable fields as the create and edit dialogs hold them. */
export interface RelationshipDraft {
  label: string;
  targetLabel: string;
  kind: RelationshipKind;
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

/** Every word of the pair table, once each, in table order. */
const LABEL_WORDS: readonly string[] = [
  ...new Set(
    LABEL_PAIRS.flatMap((pair) => [
      ...Object.values(pair.source),
      ...Object.values(pair.target),
    ]),
  ),
];

/**
 * Whether a change came from picking a suggestion. Typing, pasting, and
 * deleting fire input events with their own input types; a datalist pick
 * fires one without a type (or "insertReplacementText"), so a value from the
 * list that arrives that way was picked.
 */
function pickedSuggestion(event: React.ChangeEvent<HTMLInputElement>): boolean {
  const native = event.nativeEvent;
  const typed =
    typeof InputEvent !== "undefined" &&
    native instanceof InputEvent &&
    native.inputType !== "insertReplacementText";
  return !typed && LABEL_WORDS.includes(event.target.value);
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

/**
 * The draft as the create and update endpoints take it. An empty other-side
 * label makes the relationship one-way, and an empty description clears it.
 */
export function relationshipBody(
  draft: RelationshipDraft,
  mode: TimelineMode,
): Pick<
  CreateRelationshipRequest,
  "label" | "targetLabel" | "kind" | "description" | "start" | "end"
> {
  return {
    label: draft.label.trim(),
    targetLabel: draft.targetLabel.trim() || null,
    kind: draft.kind,
    description: draft.description.trim() || null,
    start: boundInput(draft.start, mode),
    end: boundInput(draft.end, mode),
  };
}

/**
 * The fields both relationship dialogs share: each side's label, the
 * membership switch, the period, and the description.
 *
 * When the author picks a label from the suggestions, or finishes typing one
 * (on blur), and the label belongs to a known pair, the other side's label is
 * pre-filled with the pair's word for the target's gender. A picked label
 * also becomes the word for the source's gender. The pre-fill is plain text:
 * it changes only while the other side's label is empty or still holds a
 * pre-fill, so a label the author wrote there is kept.
 *
 * A relationship that opens with the same label on both sides (one saved as
 * two-way before each side had its own label) keeps the other side in step
 * while the author edits the label, and says so, until the author edits the
 * other side's label.
 */
export function RelationshipFields({
  draft,
  onChange,
  source,
  target,
  events,
  mode,
}: {
  draft: RelationshipDraft;
  onChange: (patch: Partial<RelationshipDraft>) => void;
  source: RelationshipParty | null;
  target: RelationshipParty | null;
  events: TimelineEvent[];
  mode: TimelineMode | null;
}) {
  const id = useId();
  const suggestionsId = `${id}-label-suggestions`;
  const [mirror, setMirror] = useState(
    () =>
      draft.label.trim() !== "" && sameLabel(draft.label, draft.targetLabel),
  );
  // The other-side label the fields last wrote.
  const [prefill, setPrefill] = useState<string | null>(() =>
    mirror ? draft.targetLabel : null,
  );
  // Whether the author typed in the label since it was last picked or left,
  // so leaving a label without typing in it does not pre-fill anything.
  const labelTyped = useRef(false);

  const sourceGender = source?.gender ?? null;
  const targetGender = target?.gender ?? null;
  const targetFollows =
    draft.targetLabel.trim() === "" ||
    draft.targetLabel === prefill ||
    suggestLabels(draft.label, sourceGender, targetGender)?.targetLabel ===
      draft.targetLabel;

  const commitLabel = (label: string, picked: boolean) => {
    labelTyped.current = false;
    const suggestion = suggestLabels(label, sourceGender, targetGender);
    if (!suggestion) {
      onChange({ label });
      return;
    }
    const committed = picked ? suggestion.label : label;
    if (targetFollows) {
      setPrefill(suggestion.targetLabel);
      setMirror(false);
      onChange({ label: committed, targetLabel: suggestion.targetLabel });
    } else {
      onChange({ label: committed });
    }
  };

  const changeLabel = (event: React.ChangeEvent<HTMLInputElement>) => {
    const label = event.target.value;
    if (pickedSuggestion(event)) {
      commitLabel(label, true);
      return;
    }
    labelTyped.current = true;
    if (mirror && targetFollows) {
      setPrefill(label);
      onChange({ label, targetLabel: label });
    } else {
      onChange({ label });
    }
  };

  const setMembership = (on: boolean) => {
    if (!on) {
      onChange({ kind: "general" });
      return;
    }
    if (draft.label.trim() !== "") {
      onChange({ kind: "membership" });
      return;
    }
    // Read from the source's side: an organization source has members.
    const fromOrganization = source?.type === "ORGANIZATION";
    const label = fromOrganization ? HAS_MEMBER_LABEL : MEMBER_LABEL;
    const targetLabel = fromOrganization ? MEMBER_LABEL : HAS_MEMBER_LABEL;
    labelTyped.current = false;
    setPrefill(targetLabel);
    setMirror(false);
    onChange({ kind: "membership", label, targetLabel });
  };

  const between =
    source && target ? `How ${source.name} relates to ${target.name}.` : null;
  const back =
    source && target ? `How ${target.name} relates to ${source.name}. ` : "";
  const showMembership =
    canBeMembership(source, target) || draft.kind === "membership";

  return (
    <div className="space-y-4">
      <datalist id={suggestionsId}>
        {LABEL_WORDS.map((word) => (
          <option key={word} value={word} />
        ))}
      </datalist>
      <div className="space-y-2">
        <Label htmlFor={`${id}-label`}>Label</Label>
        <Input
          id={`${id}-label`}
          list={suggestionsId}
          autoComplete="off"
          maxLength={100}
          value={draft.label}
          onChange={changeLabel}
          onBlur={() => {
            if (labelTyped.current) {
              commitLabel(draft.label, false);
            }
          }}
          placeholder="Father of, Mentor of, Allied with..."
          aria-describedby={between ? `${id}-label-hint` : undefined}
        />
        {between && (
          <p id={`${id}-label-hint`} className="text-xs text-muted-foreground">
            {between}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-target-label`}>Other side&apos;s label</Label>
        <Input
          id={`${id}-target-label`}
          list={suggestionsId}
          autoComplete="off"
          maxLength={100}
          value={draft.targetLabel}
          onChange={(e) => onChange({ targetLabel: e.target.value })}
          placeholder="Son of, Mentored by, Allied with..."
          aria-describedby={`${id}-target-label-hint`}
        />
        <p
          id={`${id}-target-label-hint`}
          className="text-xs text-muted-foreground"
        >
          {mirror && targetFollows
            ? "This label follows the label above until you edit it."
            : `${back}Leave it empty for a one-way relationship.`}
        </p>
      </div>
      {showMembership && (
        <div className="flex items-start gap-3">
          <Switch
            id={`${id}-membership`}
            aria-labelledby={`${id}-membership-label`}
            aria-describedby={`${id}-membership-hint`}
            className="mt-0.5"
            checked={draft.kind === "membership"}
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
              The character belongs to the organization. Memberships of the same
              pair can&apos;t overlap.
            </p>
          </div>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <BoundField
          id={`${id}-start`}
          label="From"
          bound={draft.start}
          events={events}
          mode={mode}
          onChange={(start) => onChange({ start })}
        />
        <BoundField
          id={`${id}-end`}
          label="Until"
          bound={draft.end}
          events={events}
          mode={mode}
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
    </div>
  );
}
