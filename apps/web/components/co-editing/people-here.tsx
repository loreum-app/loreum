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

/** The others in a text, once each however many windows they have open. */
export function othersHere(
  people: CollabPerson[],
  ownUserId: string,
): CollabPerson[] {
  const others = new Map<string, CollabPerson>();
  for (const person of people) {
    if (person.userId === ownUserId) continue;
    const known = others.get(person.userId);
    if (!known) others.set(person.userId, person);
    else if (person.mode === "edit" || person.editing)
      others.set(person.userId, {
        ...person,
        editing: known.editing || person.editing,
      });
  }
  return [...others.values()];
}

/** Who else has the text or record open. Nothing when nobody does. */
export function PeopleHere({
  people,
  compact = false,
}: {
  people: CollabPerson[];
  /** On a narrow screen shows only the pictures. */
  compact?: boolean;
}) {
  const id = useId();
  if (people.length === 0) return null;
  const editing = people.filter((person) => person.editing);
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
        {people.map(({ userId, name, avatarUrl, mode, editing: edits }) => {
          const label = edits
            ? `${name}, editing`
            : mode === "read"
              ? `${name}, reading`
              : name;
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
