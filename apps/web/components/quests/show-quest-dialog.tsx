"use client";

import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";

/**
 * Asks before a quest is shown: the change is saved at once, and what the
 * players have read can't be taken back by hiding it again.
 */
export function ShowQuestDialog({
  open,
  onOpenChange,
  questName,
  audience,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  questName: string;
  /** Who will see it, such as "players". */
  audience: string;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{`Show "${questName}" to your ${audience}?`}</DialogTitle>
          <DialogDescription>
            They can see its name, summary, status, quest giver, and reward
            right away, and later changes to these as you make them. The
            flowchart and your notes stay hidden.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
          >
            {`Show to ${audience}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
