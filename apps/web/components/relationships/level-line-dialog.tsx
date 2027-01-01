"use client";

import { useState } from "react";
import { TREE_LIMITS, type TreeLevel } from "@loreum/types";
import { levelLineText } from "@loreum/references";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { readLevelLine } from "@/lib/tree-levels";

type LineText = Pick<TreeLevel, "level" | "name">;

const isTooHigh = ({ level }: LineText) =>
  level !== null && (level < 1 || level > TREE_LIMITS.level);

/** Gives a new level line its level or name, or changes one that is there. */
export function LevelLineDialog({
  line,
  onSave,
  onRemove,
  onClose,
}: {
  /** Null for a new line. */
  line: TreeLevel | null;
  /** Returns why the tree can't have the line, or null. */
  onSave: (text: LineText) => string | null;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(line ? String(line.level ?? line.name) : "");
  const [problem, setProblem] = useState<string | null>(null);

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const read = readLevelLine(text);
    if (!read) {
      setProblem("Enter a level or a name.");
    } else if (isTooHigh(read)) {
      setProblem(
        `Enter a level from 1 to ${TREE_LIMITS.level.toLocaleString("en")}.`,
      );
    } else {
      setProblem(onSave(read));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            {line ? levelLineText(line) : "Add level line"}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={save} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="level-line-text">Level or name</Label>
            <Input
              id="level-line-text"
              autoFocus
              autoComplete="off"
              maxLength={TREE_LIMITS.levelName}
              placeholder="10 or Bronze Age"
              value={text}
              aria-invalid={problem !== null}
              aria-describedby="level-line-help"
              onChange={(event) => {
                setText(event.target.value);
                setProblem(null);
              }}
            />
            {problem ? (
              <p
                id="level-line-help"
                role="alert"
                className="text-sm text-destructive"
              >
                {problem}
              </p>
            ) : (
              <p id="level-line-help" className="text-sm text-muted-foreground">
                Every card past the line needs it.
              </p>
            )}
          </div>
          <DialogFooter>
            {line && (
              <Button
                type="button"
                variant="ghost"
                className="text-destructive sm:mr-auto"
                onClick={onRemove}
              >
                Remove
              </Button>
            )}
            <Button type="submit">{line ? "Save" : "Add"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
