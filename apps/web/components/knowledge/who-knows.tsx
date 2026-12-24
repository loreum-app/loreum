"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ChevronDown, Eye, Lock } from "lucide-react";
import type { KnowledgeKind, WorldMembersResponse } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Label } from "@loreum/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@loreum/ui/popover";
import { onWorldWrite } from "@/lib/api";
import {
  isUndoPath,
  knowledgeAnswer,
  removeGrant,
  setGrant,
  withChange,
  type GrantsChange,
  type KnowledgeDraft,
} from "@/lib/knowledge";
import {
  createKnowledgeStore,
  type KnowledgeStore,
  type SavedGrants,
} from "@/lib/knowledge-store";
import { playedAtTable } from "@/lib/members";
import { useMembership } from "@/lib/membership-context";
import { useCanAuthor, useWorldKind } from "@/lib/project-context";
import { cn } from "@/lib/utils";
import { WhoKnowsPanel } from "./who-knows-panel";

export type WorldMembers = WorldMembersResponse["members"];

/**
 * Records the API lets nobody mark secret while the server has collaboration
 * off (no membership loads then). Names, status changes, and quests could be
 * hidden before collaboration existed.
 */
const NEEDS_COLLABORATION: ReadonlySet<KnowledgeKind> = new Set([
  "entity",
  "lore",
  "event",
  "era",
  "relationship",
]);

export interface WhoKnowsProps {
  /** The button's id. */
  id: string;
  projectSlug: string;
  kind: KnowledgeKind;
  /** Null for a record that isn't saved yet, which nobody knows so far. */
  recordId: string | null;
  value: KnowledgeDraft;
  onChange: (value: KnowledgeDraft) => void;
  /**
   * What the control is about, for one of several in a list, such as a
   * name. The visible label is left out then.
   */
  about?: string;
  /** Leaves out the visible label, for a form that shows its own. */
  hideLabel?: boolean;
  /**
   * Saves each changed grant at once through this store. `onChange` then
   * reports only whether the record is secret.
   */
  store?: KnowledgeStore;
  /**
   * How many grants the record came with. The button states the number, and
   * the grants load when the panel opens.
   */
  grantCount?: number;
  className?: string;
}

/**
 * "Who knows this?": a button that states the answer and opens a panel to
 * change it. The surrounding form holds the value and saves it with the
 * record, unless it gives a store. Only authors see it.
 */
export function WhoKnows(props: WhoKnowsProps) {
  const canAuthor = useCanAuthor();
  const membership = useMembership();
  // Stays once shown, so switching an old secret off can be taken back.
  const [wasSecret, setWasSecret] = useState(props.value.secret);
  if (props.value.secret && !wasSecret) setWasSecret(true);
  if (!canAuthor) return null;
  if (
    NEEDS_COLLABORATION.has(props.kind) &&
    membership === null &&
    !props.value.secret &&
    !wasSecret
  ) {
    return null;
  }
  return <Control key={`${props.kind}/${props.recordId}`} {...props} />;
}

/** What a record that isn't saved yet has: no grants. */
const NOBODY: SavedGrants = { state: "loaded", grants: [] };

function answerFor(
  secret: boolean,
  saved: SavedGrants,
  change: GrantsChange | null,
  grantCount: number | undefined,
): string {
  if (saved.state !== "loaded" && grantCount) {
    return `Secret, shared (${grantCount})`;
  }
  return knowledgeAnswer(
    secret,
    withChange(saved.state === "loaded" ? saved.grants : [], change),
  );
}

function Control({
  id,
  projectSlug,
  kind,
  recordId,
  value,
  onChange,
  about,
  hideLabel = about !== undefined,
  store: savingStore,
  grantCount,
  className,
}: WhoKnowsProps) {
  const [open, setOpen] = useState(false);
  const worldKind = useWorldKind();
  // A form's own store only reads. The form saves the change.
  const [ownStore] = useState(() =>
    createKnowledgeStore(projectSlug, kind, recordId ?? ""),
  );
  const store = savingStore ?? ownStore;
  const { unsaved, error, ...read } = useSyncExternalStore(
    store.subscribe,
    store.getState,
    store.getState,
  );
  const wanted =
    recordId !== null && (open || (value.secret && grantCount === undefined));
  useEffect(() => {
    if (wanted) void store.load();
  }, [store, wanted]);
  useEffect(
    () =>
      onWorldWrite((slug, path) => {
        if (slug === projectSlug && isUndoPath(path)) void store.refresh();
      }),
    [store, projectSlug],
  );

  const saved = recordId === null ? NOBODY : read.saved;
  const savedGrants = saved.state === "loaded" ? saved.grants : [];
  const change = savingStore ? unsaved : value.grants;
  const setChange = (grants: GrantsChange | null) => {
    if (savingStore) savingStore.change(grants);
    else onChange({ ...value, grants });
  };
  const answer = answerFor(value.secret, saved, change, grantCount);
  const Icon = value.secret ? Lock : Eye;
  const question = about ? `Who knows ${about}?` : "Who knows this?";
  const failure = error !== null && (
    <div role="alert" className="space-y-1.5 text-xs text-destructive">
      <p>{error}</p>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={store.retry}>
          Try again
        </Button>
        <Button variant="ghost" size="sm" onClick={store.discard}>
          Discard
        </Button>
      </div>
    </div>
  );

  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <div
        className={cn(
          "flex min-w-0 items-center gap-3",
          !hideLabel && "justify-between",
        )}
      >
        {!hideLabel && (
          <Label htmlFor={id} className="shrink-0">
            Who knows this?
          </Label>
        )}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <Button
                id={id}
                type="button"
                variant="outline"
                size={kind === "section" ? "xs" : "default"}
                aria-label={`${question} ${answer}`}
                className="min-w-0 shrink font-normal"
              />
            }
          >
            <Icon aria-hidden className="text-muted-foreground" />
            <span className="truncate">{answer}</span>
            <ChevronDown aria-hidden className="text-muted-foreground" />
          </PopoverTrigger>
          <PopoverContent
            align={kind === "section" ? "start" : "end"}
            className="max-h-(--available-height) w-[22rem] max-w-[calc(100vw-1rem)] gap-3 overflow-y-auto p-3"
          >
            <WhoKnowsPanel
              id={id}
              projectSlug={projectSlug}
              question={question}
              hasPlayers={worldKind !== null && playedAtTable(worldKind)}
              alwaysSecret={kind === "section"}
              secret={value.secret}
              grants={withChange(savedGrants, change)}
              saved={saved}
              onRetry={() => void store.load()}
              commitNotesOnBlur={savingStore !== undefined}
              onSecretChange={(secret) => onChange({ ...value, secret })}
              onSet={(grant) => setChange(setGrant(savedGrants, change, grant))}
              onRemove={(recipient) =>
                setChange(removeGrant(savedGrants, change, recipient))
              }
            />
            {open && failure}
          </PopoverContent>
        </Popover>
      </div>
      {!open && failure}
    </div>
  );
}
