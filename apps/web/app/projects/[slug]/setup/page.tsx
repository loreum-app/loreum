"use client";

import { WorldSetupPanel } from "@/components/members/world-setup-panel";
import { useMembership } from "@/lib/members";

export default function SetupPage() {
  const membership = useMembership();
  return (
    <div className="p-4 md:p-6">
      {!membership ? (
        // The API hides the members routes while collaboration is off.
        <p className="text-sm text-muted-foreground">
          Members aren&apos;t available yet.
        </p>
      ) : membership.role === "PLAYER" ? (
        <p className="text-sm text-muted-foreground">
          Only the people who run this world can open its setup.
        </p>
      ) : (
        <WorldSetupPanel />
      )}
    </div>
  );
}
