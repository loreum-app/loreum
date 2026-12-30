"use client";

import { MembersPanel } from "@/components/members/members-panel";
import { useMembership } from "@/lib/members";

export default function MembersPage() {
  const membership = useMembership();
  return membership ? (
    <MembersPanel />
  ) : (
    // The API hides the members routes while collaboration is off.
    <p className="text-sm text-muted-foreground">
      Members aren&apos;t available yet.
    </p>
  );
}
