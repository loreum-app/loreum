"use client";

import { useId } from "react";
import type { CollabPerson } from "@loreum/types";
import {
  Avatar,
  AvatarFallback,
  AvatarGroup,
  AvatarImage,
} from "@loreum/ui/avatar";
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
    if (!known || known.mode === "read") others.set(person.userId, person);
  }
  return [...others.values()];
}

/** Who else has the text open. Nothing when nobody does. */
export function PeopleHere({ people }: { people: CollabPerson[] }) {
  const id = useId();
  if (people.length === 0) return null;
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span id={id}>Here now</span>
      <AvatarGroup role="list" aria-labelledby={id}>
        {people.map(({ userId, name, avatarUrl, mode }) => {
          const label = mode === "read" ? `${name}, reading` : name;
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
              <span className="sr-only">{label}</span>
            </Avatar>
          );
        })}
      </AvatarGroup>
    </div>
  );
}
