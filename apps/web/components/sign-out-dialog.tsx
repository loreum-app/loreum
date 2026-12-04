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
import { useAuth } from "@/lib/auth-context";

/**
 * Asks before signing out discards this browser's unsaved drafts. Mounted
 * once, in the root layout; useAuth's logout opens it.
 */
export function SignOutDialog() {
  const { signOutQuestion, answerSignOut } = useAuth();
  const count = signOutQuestion?.draftCount ?? 0;
  return (
    <Dialog
      open={signOutQuestion !== null}
      onOpenChange={(next) => {
        if (!next) void answerSignOut(false);
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Sign out?</DialogTitle>
          <DialogDescription>
            You have unsaved changes in {count}{" "}
            {count === 1 ? "place" : "places"}. Signing out discards them.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => void answerSignOut(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => void answerSignOut(true)}
          >
            Sign out
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
