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
 * Asks before a change to a map, with one button for each answer. Every answer
 * closes the dialog, and Cancel changes nothing.
 */
export function AskDialog({
  open,
  onClose,
  title,
  description,
  answers,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  /** The last one is the main answer. */
  answers: { label: string; onChoose: () => void }[];
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {answers.map(({ label, onChoose }, index) => (
            <Button
              key={label}
              variant={index === answers.length - 1 ? "default" : "outline"}
              onClick={() => {
                onChoose();
                onClose();
              }}
            >
              {label}
            </Button>
          ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
