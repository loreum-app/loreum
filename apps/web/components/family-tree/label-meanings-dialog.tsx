"use client";

import { useEffect, useRef, useState } from "react";
import type { Relationship, RelationshipFamily } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { api, ApiError } from "@/lib/api";
import { setFamilies } from "@/lib/family-tree/api";
import { type LabelGroup, labelGroups } from "@/lib/family-tree/label-groups";
import { countOf, FAMILY_ITEMS } from "@/lib/family-tree/words";

/** The choice that stores no meaning, as the list needs a value for it. */
const BY_LABELS = "by_labels";
type Choice = RelationshipFamily | typeof BY_LABELS;
const ITEMS: Record<Choice, string> = {
  [BY_LABELS]: "Leave it to the labels",
  ...FAMILY_ITEMS,
};
const CHOICES = Object.entries(ITEMS) as [Choice, string][];

/**
 * Lets an author say which of their own labels mean family, for every
 * relationship that has them at once.
 */
export function LabelMeaningsDialog({
  open,
  onOpenChange,
  projectSlug,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  /**
   * Called after each attempt that saved something, with every history entry
   * since the dialog opened, the latest last.
   */
  onSaved: (historyEntryIds: string[]) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {open && (
          <Meanings
            projectSlug={projectSlug}
            onSaved={onSaved}
            close={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Meanings({
  projectSlug,
  onSaved,
  close,
}: {
  projectSlug: string;
  onSaved: (historyEntryIds: string[]) => void;
  close: () => void;
}) {
  const [groups, setGroups] = useState<LabelGroup[] | null>(null);
  const [chosen, setChosen] = useState<
    ReadonlyMap<string, RelationshipFamily | null>
  >(new Map());
  // What is stored now, by relationship. A save that failed halfway changed
  // some, and the next one sends only what still differs.
  const [stored, setStored] = useState<
    ReadonlyMap<string, RelationshipFamily | null>
  >(new Map());
  const entryIds = useRef<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    api<Relationship[]>(`/projects/${projectSlug}/relationships`).then(
      (relationships) => {
        if (stale) return;
        setGroups(labelGroups(relationships));
        setStored(new Map(relationships.map(({ id, family }) => [id, family])));
      },
      (err: unknown) => {
        if (stale) return;
        setError(
          err instanceof ApiError
            ? `The labels couldn't load. ${err.message}`
            : "The labels couldn't load.",
        );
      },
    );
    return () => {
      stale = true;
    };
  }, [projectSlug]);

  const choiceOf = (group: LabelGroup) => {
    const choice = chosen.get(group.key);
    return choice === undefined ? group.family : choice;
  };
  const changes = (groups ?? []).flatMap((group) => {
    const family = choiceOf(group);
    return group.relationships.flatMap(({ id }) =>
      stored.get(id) === family ? [] : [{ id, family }],
    );
  });

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || changes.length === 0) return;
    setSaving(true);
    setError(null);
    const before = entryIds.current.length;
    try {
      await setFamilies(projectSlug, changes, (saved, entryId) => {
        if (entryId !== null) entryIds.current.push(entryId);
        setStored(
          (current) =>
            new Map([
              ...current,
              ...saved.map(({ id, family }) => [id, family] as const),
            ]),
        );
      });
      close();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "The labels couldn't be saved.",
      );
      setSaving(false);
    }
    if (entryIds.current.length > before) onSaved([...entryIds.current]);
  };

  return (
    <form onSubmit={(event) => void save(event)}>
      <DialogHeader>
        <DialogTitle>Your own labels</DialogTitle>
        <DialogDescription>
          Loreum knows labels such as &ldquo;Father of&rdquo; and &ldquo;Married
          to&rdquo;. Say which of your other labels mean family, and they join
          the tree. Everyone who can see a relationship can see this too.
        </DialogDescription>
      </DialogHeader>
      <div className="mt-4 max-h-[55svh] overflow-y-auto">
        {groups === null
          ? error === null && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Loading...
              </p>
            )
          : groups.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Every relationship between characters has a label Loreum knows.
              </p>
            )}
        {groups !== null && groups.length > 0 && (
          <ul className="divide-y rounded-xl border">
            {groups.map((group) => (
              <Group
                key={group.key}
                group={group}
                value={choiceOf(group)}
                onChange={(family) =>
                  setChosen((current) =>
                    new Map(current).set(group.key, family),
                  )
                }
              />
            ))}
          </ul>
        )}
      </div>
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter className="mt-4">
        <Button type="submit" disabled={saving || changes.length === 0}>
          {saving ? "Saving..." : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Group({
  group,
  value,
  onChange,
}: {
  group: LabelGroup;
  value: RelationshipFamily | null;
  onChange: (family: RelationshipFamily | null) => void;
}) {
  const { label, targetLabel, relationships, unclear, unsettled } = group;
  const example = relationships[0]!;
  const words = targetLabel === null ? label : `${label} / ${targetLabel}`;
  return (
    <li className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="font-medium">{words}</p>
        <p className="text-xs text-muted-foreground">
          {countOf(relationships.length, "relationship")}
          {unclear && ", and the two labels name different kinds of family"}
          {unsettled && !unclear && ", left out of the tree"}
        </p>
      </div>
      <div className="flex shrink-0 flex-col gap-1 sm:w-60">
        <p className="text-xs text-muted-foreground">
          {example.sourceEntity.name} is to {example.targetEntity.name}:
        </p>
        <Select<Choice>
          items={ITEMS}
          value={value ?? BY_LABELS}
          onValueChange={(next) =>
            next && onChange(next === BY_LABELS ? null : next)
          }
        >
          <SelectTrigger
            aria-label={`What ${words} means`}
            className="w-full pointer-coarse:h-11"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CHOICES.map(([meaning, word]) => (
              <SelectItem key={meaning} value={meaning}>
                {word}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </li>
  );
}
