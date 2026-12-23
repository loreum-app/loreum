"use client";

import { MembersPanel } from "@/components/members/members-panel";
import { useMembership } from "@/lib/members";

export default function MembersPage() {
  const membership = useMembership();
  return (
    <div className="p-4 md:p-6">
      {membership ? (
        <MembersPanel />
      ) : (
        // The API hides the members routes while collaboration is off.
        <p className="text-sm text-muted-foreground">
          Members aren&apos;t available yet.
        </p>
      )}
    </div>
  );
}
