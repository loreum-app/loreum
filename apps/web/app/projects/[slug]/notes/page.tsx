"use client";

import { Suspense } from "react";
import { NotesWorkspace } from "@/components/notes/notes-workspace";
import { useMembership } from "@/lib/members";

export default function NotesPage() {
  const membership = useMembership();
  if (!membership) {
    // The API hides the notes routes while collaboration is off.
    return (
      <p className="p-4 text-sm text-muted-foreground md:p-6">
        Notes aren&apos;t available yet.
      </p>
    );
  }
  return (
    <Suspense>
      <NotesWorkspace membership={membership} />
    </Suspense>
  );
}
