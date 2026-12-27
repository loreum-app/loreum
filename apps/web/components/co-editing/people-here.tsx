"use client";

import { useId } from "react";
import type { CollabPerson } from "@loreum/types";
import {
  Avatar,
  AvatarFallback,
  AvatarGroup,
  AvatarImage,
} from "@loreum/ui/avatar";
import { Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import { personColor } from "./person-color";

/** Everyone once, however many windows they have open. */
function onePerPerson(people: CollabPerson[]): CollabPerson[] {
  const known = new Map<string, CollabPerson>();
  for (const person of people) {
    const before = known.get(person.userId);
    if (!before) known.set(person.userId, person);
    else if (person.mode === "edit" || person.editing)
      known.set(person.userId, {
        ...person,
        editing: before.editing || person.editing,
      });
  }
  return [...known.values()];
}

/** The others in a text, once each however many windows they have open. */
export function othersHere(
  people: CollabPerson[],
  ownUserId: string,
): CollabPerson[] {
  return onePerPerson(people).filter((person) => person.userId !== ownUserId);
}

/**
 * Who has the text or record open, the person looking last. Nothing when they
 * are alone. The words say what the others do.
 */
export function PeopleHere({
  people,
  ownUserId,
  compact = false,
}: {
  people: CollabPerson[];
  ownUserId: string;
  /** On a narrow screen shows only the pictures. */
  compact?: boolean;
}) {
  const id = useId();
  const others = othersHere(people, ownUserId);
  if (others.length === 0) return null;
  const own = onePerPerson(people).filter(
    (person) => person.userId === ownUserId,
  );
  const editing = others.filter((person) => person.editing);
  const words = cn(compact && "max-sm:sr-only");
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span id={id} className={words}>
        {editing.length === 0
          ? "Here now"
          : editing.length === 1
            ? `${editing[0]!.name} is editing`
            : `${editing.length} people are editing`}
      </span>
      <AvatarGroup role="list" aria-labelledby={id}>
        {[...others, ...own].map((person) => {
          const { userId, name, avatarUrl, mode, editing: edits } = person;
          const who = userId === ownUserId ? `${name} (you)` : name;
          const label = edits
            ? `${who}, editing`
            : mode === "read"
              ? `${who}, reading`
              : who;
          return (
            <Avatar
              key={userId}
              size="sm"
              role="listitem"
              title={label}
              className="outline-2 outline-(--person)"
              style={{ "--person": personColor(userId) } as React.CSSProperties}
            >
              {avatarUrl && <AvatarImage src={avatarUrl} alt="" />}
              <AvatarFallback
                aria-hidden
                className="bg-(--person) font-medium text-white"
              >
                {name.charAt(0).toUpperCase()}
              </AvatarFallback>
              {edits && (
                <span
                  aria-hidden
                  className="absolute -right-0.5 -bottom-0.5 z-10 flex size-3 items-center justify-center rounded-full bg-background text-foreground"
                >
                  <Pencil className="size-2" />
                </span>
              )}
              <span className="sr-only">{label}</span>
            </Avatar>
          );
        })}
      </AvatarGroup>
    </div>
  );
}
