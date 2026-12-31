"use client";

import { useState } from "react";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";

/** Asks for the name of a conversation's new outcome. */
export function NewOutcomeDialog({
  open,
  onOpenChange,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const reset = () => setName("");
  const guardedOpenChange = useDialogCloseGuard(
    open,
    name !== "",
    onOpenChange,
    reset,
  );
  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim()) return;
            reset();
            onAdd(name.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>New outcome</DialogTitle>
            <DialogDescription>
              The conversation gets a reply with this name.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-2">
            <Label htmlFor="outcome-name">Name</Label>
            <Input
              id="outcome-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Agrees to help"
              maxLength={200}
              autoFocus
            />
          </div>
          <DialogFooter className="mt-4">
            <Button type="submit" disabled={!name.trim()}>
              Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
