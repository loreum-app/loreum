"use client";

import { Button } from "@loreum/ui/button";
import type { UnsavedGroup } from "@/lib/quests/change-queue";

/**
 * Changes that couldn't be saved, with why, the text typed in them, and what
 * can be done about each group.
 */
export function UnsavedChanges<Change>({
  groups,
  typedIn,
  onRetry,
  onDiscard,
}: {
  groups: readonly UnsavedGroup<Change>[];
  typedIn: (change: Change) => string[];
  onRetry: (groupId: number) => void;
  onDiscard: (groupId: number) => void;
}) {
  if (groups.length === 0) return null;
  return (
    <div className="max-h-[40svh] shrink-0 divide-y divide-destructive/40 overflow-y-auto border-b border-destructive/40">
      {groups.map(({ id, message, changes }) => {
        const texts = changes.flatMap(({ change }) => typedIn(change));
        return (
          <div
            key={id}
            role="alert"
            className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm md:px-7"
          >
            <div className="min-w-48 flex-1">
              <p className="text-destructive">{message}</p>
              {texts.length > 0 && (
                <ul
                  aria-label="Text that isn’t saved"
                  className="mt-1 max-h-24 space-y-0.5 overflow-y-auto text-[13px] break-words whitespace-pre-line text-foreground"
                >
                  {texts.map((text, index) => (
                    <li key={index}>{text}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => onRetry(id)}>
                Save them again
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onDiscard(id)}>
                Discard them
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
