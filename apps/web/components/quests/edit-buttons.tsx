"use client";

import { Redo2, TriangleAlert, Undo2 } from "lucide-react";
import { Button } from "@loreum/ui/button";
import type { QuestEditing } from "@/components/quests/use-quest-editor";
import { cn } from "@/lib/utils";

/** The frame of the toolbars over the flowchart. */
export const toolbarClass =
  "pointer-events-auto flex items-center gap-0.5 rounded-xl border bg-card p-1";

export function UndoButtons({
  editor,
}: {
  editor: Pick<QuestEditing, "undo" | "redo" | "canUndo" | "canRedo">;
}) {
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Undo"
        disabled={!editor.canUndo}
        onClick={editor.undo}
      >
        <Undo2 />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Redo"
        disabled={!editor.canRedo}
        onClick={editor.redo}
      >
        <Redo2 />
      </Button>
    </>
  );
}

/** Counts the paths that lead nowhere yet, and shows the next one. */
export function DeadEndButton({
  count,
  onShowNext,
  className,
}: {
  count: number;
  onShowNext: () => void;
  className?: string;
}) {
  if (count === 0) return null;
  return (
    <button
      type="button"
      onClick={onShowNext}
      className={cn(
        "pointer-events-auto flex h-10 items-center gap-2 rounded-xl border bg-card px-3.5 text-[13px] font-medium text-signal-text transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
        className,
      )}
    >
      <TriangleAlert aria-hidden className="size-[15px]" />
      {count === 1
        ? "1 path leads nowhere yet"
        : `${count} paths lead nowhere yet`}
    </button>
  );
}
