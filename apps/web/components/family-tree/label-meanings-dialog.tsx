"use client";

import { useEffect, useState } from "react";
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
import { countOf, FAMILY_CHOICES, FAMILY_ITEMS } from "@/lib/family-tree/words";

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
  /** The history entries to undo the change with, the latest last. */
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
  const [chosen, setChosen] = useState<ReadonlyMap<string, RelationshipFamily>>(
    new Map(),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    api<Relationship[]>(`/projects/${projectSlug}/relationships`).then(
      (relationships) => {
        if (!stale) setGroups(labelGroups(relationships));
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

  const changed = (groups ?? []).filter((group) => chosen.has(group.key));

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || changed.length === 0) return;
    setSaving(true);
    setError(null);
    const saved: string[] = [];
    try {
      await setFamilies(
        projectSlug,
        changed.flatMap(({ key, relationships }) =>
          relationships.map(({ id }) => ({ id, family: chosen.get(key)! })),
        ),
        (entryId) => {
          if (entryId !== null) saved.push(entryId);
        },
      );
      close();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "The labels couldn't be saved.",
      );
      setSaving(false);
    }
    if (saved.length > 0) onSaved(saved);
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
                value={chosen.get(group.key) ?? group.meaning}
                onChange={(meaning) =>
                  setChosen((current) => {
                    const next = new Map(current);
                    // An unclear label can be settled as "Not family".
                    if (meaning === group.meaning && !group.unclear) {
                      next.delete(group.key);
                    } else {
                      next.set(group.key, meaning);
                    }
                    return next;
                  })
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
        <Button type="submit" disabled={saving || changed.length === 0}>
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
  value: RelationshipFamily;
  onChange: (meaning: RelationshipFamily) => void;
}) {
  const { label, targetLabel, relationships, unclear } = group;
  const example = relationships[0]!;
  const words = targetLabel === null ? label : `${label} / ${targetLabel}`;
  return (
    <li className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="font-medium">{words}</p>
        <p className="text-xs text-muted-foreground">
          {countOf(relationships.length, "relationship")}
          {unclear && ", and the two labels name different kinds of family"}
        </p>
      </div>
      <div className="flex shrink-0 flex-col gap-1 sm:w-60">
        <p className="text-xs text-muted-foreground">
          {example.sourceEntity.name} is to {example.targetEntity.name}:
        </p>
        <Select<RelationshipFamily>
          items={FAMILY_ITEMS}
          value={value}
          onValueChange={(next) => next && onChange(next)}
        >
          <SelectTrigger
            aria-label={`What ${words} means`}
            className="w-full pointer-coarse:h-11"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FAMILY_CHOICES.map(([meaning, word]) => (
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
