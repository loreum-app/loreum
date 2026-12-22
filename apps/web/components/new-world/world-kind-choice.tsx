"use client";

import type { WorldKind } from "@loreum/types";
import { cn } from "@/lib/utils";

const KINDS: { value: WorldKind; name: string; roles: string }[] = [
  {
    value: "STORY",
    name: "A story",
    roles: "You're the author, and you invite Readers.",
  },
  {
    value: "GAME",
    name: "A game",
    roles: "You're the GM, and you invite Players.",
  },
];

/**
 * Asks whether a new world is a story or a game, which decides what the
 * people the owner invites are called and whether those who aren't
 * Authors/GMs play characters. The owner and Authors/GMs with admin rights
 * can change it later on the world's setup page.
 */
export function WorldKindChoice({
  value,
  onChange,
  disabled = false,
}: {
  value: WorldKind;
  onChange: (kind: WorldKind) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-sm font-medium leading-none">
        Is this a story or a game?
      </legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {KINDS.map((kind) => {
          const id = `world-kind-${kind.value.toLowerCase()}`;
          return (
            <label
              key={kind.value}
              htmlFor={id}
              className={cn(
                "flex cursor-pointer gap-2.5 rounded-lg border bg-card px-3 py-2.5 text-sm transition-colors hover:border-foreground/20 has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                disabled && "cursor-not-allowed opacity-60",
              )}
            >
              <input
                id={id}
                type="radio"
                name="world-kind"
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                checked={value === kind.value}
                onChange={() => onChange(kind.value)}
                aria-describedby={`${id}-roles`}
              />
              <span>
                <span className="font-medium">{kind.name}</span>
                <span
                  id={`${id}-roles`}
                  className="mt-0.5 block text-xs text-muted-foreground"
                >
                  {kind.roles}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        A novel series or a screenplay is a story; a tabletop campaign is a
        game. Readers in a story read and comment but don&apos;t play
        characters; in a game, each Player plays the characters you give them.
        For example, a friend reading your draft is a Reader, and someone
        playing Kael at your table is a Player. You, and anyone you give admin
        rights, can change this later on the world&apos;s setup page.
      </p>
    </fieldset>
  );
}
