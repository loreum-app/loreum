"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { MembersPanel } from "@/components/members/members-panel";
import { useMembership } from "@/lib/members";

export default function MembersPage() {
  const membership = useMembership();
  // The Dashboard's Invite button opens the page with its form.
  const inviting = useSearchParams().get("invite") === "1";
  const router = useRouter();
  const pathname = usePathname();
  // The form is open by now, and a reload shouldn't open it again.
  useEffect(() => {
    if (inviting) router.replace(pathname);
  }, [inviting, router, pathname]);
  return (
    <div className="p-4 md:p-6">
      {membership ? (
        <MembersPanel startInviting={inviting} />
      ) : (
        // The API hides the members routes while collaboration is off.
        <p className="text-sm text-muted-foreground">
          Members aren&apos;t available yet.
        </p>
      )}
    </div>
  );
}
