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
import { useDiscardQuestion } from "@/lib/unsaved-changes";

/**
 * The "Discard changes?" question for confirmDiscard and for leaving a page
 * with unsaved edits. Mounted once, in the root layout.
 */
export function UnsavedChangesDialog() {
  const { open, answer } = useDiscardQuestion();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) answer(false);
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Discard changes?</DialogTitle>
          <DialogDescription>
            Your changes have not been saved.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => answer(false)}>
            Stay
          </Button>
          <Button variant="destructive" onClick={() => answer(true)}>
            Discard
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
