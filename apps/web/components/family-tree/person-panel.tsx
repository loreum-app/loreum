"use client";

import Link from "next/link";
import { Fragment, useEffect, useRef } from "react";
import { Crosshair, Lock, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button, buttonVariants } from "@loreum/ui/button";
import type { FamilyPerson } from "@loreum/types";
import type { RelativeRequest } from "@/components/dialogs/create-relationship-dialog";
import { EntityThumb } from "@/components/wiki/entity-image";
import {
  childNote,
  lifeText,
  type RelativeGroup,
  relativeGroups,
} from "@/lib/family-tree/describe";
import type { FamilyGraph } from "@/lib/family-tree/graph";
import { cn } from "@/lib/utils";

/** How much of the view the panel covers in a narrow window, as below. */
export const PANEL_SHARE = 0.65;

/** What authors can do from the tree. Absent for everyone else. */
export interface FamilyEditing {
  onAdd: (request: RelativeRequest) => void;
  onEdit: (relationshipId: string) => void;
  /** Deletes the relationship between the two, and offers to undo it. */
  onRemove: (
    relationshipId: string,
    relative: FamilyPerson,
    person: FamilyPerson,
  ) => void;
}

const MEANINGS: Record<RelativeGroup["title"], RelativeRequest["meaning"]> = {
  Parents: "parent",
  Partners: "partner",
  Children: "child",
  Siblings: "sibling",
};

/** One person's close relatives, beside the tree or the list. */
export function PersonPanel({
  graph,
  personId,
  isFocus,
  href,
  editing,
  onSelect,
  onCenter,
  onClose,
}: {
  graph: FamilyGraph;
  personId: string;
  isFocus: boolean;
  /** The person's own page. */
  href: string;
  editing?: FamilyEditing;
  onSelect: (id: string) => void;
  onCenter: () => void;
  onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  // Moves the keyboard and screen readers to what just opened.
  useEffect(() => {
    if (!panel.current) return;
    panel.current.scrollTop = 0;
    panel.current.focus({ preventScroll: true });
  }, [personId]);

  const person = graph.people.get(personId)!;
  const details = [lifeText(person), childNote(graph, personId)].filter(
    (text) => text !== null,
  );
  // Authors see the empty groups too, to add to them.
  const groups = relativeGroups(graph, personId).filter(
    ({ rows }) => editing || rows.length > 0,
  );

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={`Family of ${person.name}`}
      onKeyDown={(event) => {
        // A dialog opened from here is outside this element, but React still
        // sends its keys through it.
        if (
          event.key === "Escape" &&
          event.currentTarget.contains(event.target as Node)
        ) {
          event.stopPropagation();
          onClose();
        }
      }}
      className="absolute inset-x-0 bottom-0 z-20 max-h-[65%] overflow-y-auto border-t bg-background p-4 outline-none md:static md:max-h-none md:w-[320px] md:shrink-0 md:border-t-0 md:border-l"
    >
      <div className="flex items-start gap-3">
        <EntityThumb
          imageUrl={person.imageUrl}
          imageCrop={person.imageCrop}
          type="CHARACTER"
          size="md"
        />
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <h2 className="text-base leading-snug font-medium">{person.name}</h2>
          {details.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {details.join(" · ")}
            </p>
          )}
          {person.secret && (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Lock className="size-3" /> Secret
            </p>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="-mt-1 -mr-1 shrink-0 pointer-coarse:size-11"
          aria-label="Close"
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {!isFocus && (
          <Button
            variant="outline"
            size="sm"
            className="pointer-coarse:h-11"
            onClick={onCenter}
          >
            <Crosshair />
            Center the tree here
          </Button>
        )}
        <Link
          href={href}
          className={cn(
            buttonVariants({ variant: "outline", size: "sm" }),
            "pointer-coarse:h-11",
          )}
        >
          Open page
        </Link>
      </div>
      {groups.map(({ title, rows }) => (
        <section key={title} aria-label={title} className="mt-5">
          <div className="flex min-h-7 items-center justify-between gap-2">
            <h3 className="text-sm font-medium">{title}</h3>
            {editing && (
              <Button
                variant="ghost"
                size="sm"
                className="pointer-coarse:h-11"
                aria-label={`Add a ${MEANINGS[title]} of ${person.name}`}
                onClick={() =>
                  editing.onAdd({ person, meaning: MEANINGS[title] })
                }
              >
                <Plus />
                Add
              </Button>
            )}
          </div>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">None recorded</p>
          ) : (
            <ul className="mt-1 divide-y rounded-lg border">
              {rows.map(({ id, note, tieIds, secret }) => {
                const relative = graph.people.get(id)!;
                return (
                  <li key={id} className="flex items-center gap-1 pr-1">
                    <button
                      type="button"
                      onClick={() => onSelect(id)}
                      className="min-w-0 flex-1 rounded-lg px-3 py-2 text-left text-sm [overflow-wrap:anywhere] hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      {relative.name}
                      {note && (
                        <span className="block text-xs text-muted-foreground">
                          {note}
                        </span>
                      )}
                    </button>
                    {secret && (
                      <Lock
                        aria-label="Secret relationship"
                        className="size-3 shrink-0 text-muted-foreground"
                      />
                    )}
                    {editing &&
                      tieIds.map((tieId) => (
                        <Fragment key={tieId}>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7 shrink-0 pointer-coarse:size-11"
                            title="Edit"
                            aria-label={`Edit the relationship with ${relative.name}`}
                            onClick={() => editing.onEdit(tieId)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7 shrink-0 pointer-coarse:size-11"
                            title="Remove"
                            aria-label={`Remove ${relative.name} from the family of ${person.name}`}
                            onClick={() =>
                              editing.onRemove(tieId, relative, person)
                            }
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </Fragment>
                      ))}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ))}
    </aside>
  );
}
