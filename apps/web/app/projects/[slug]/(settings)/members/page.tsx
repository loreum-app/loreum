"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { MembersPanel } from "@/components/members/members-panel";
import { useAuth } from "@/lib/auth-context";
import { useMembership } from "@/lib/members";

export default function MembersPage() {
  const membership = useMembership();
  const { user } = useAuth();
  // The Dashboard's Invite button opens the page with its form, and the
  // checkout comes back to what needed the Team plan.
  const params = useSearchParams();
  const inviting = params.get("invite") === "1";
  const promoting = params.get("promote");
  const checkoutDone = params.get("checkout") === "success";
  const router = useRouter();
  const pathname = usePathname();
  // What they ask for is open by now, and a reload shouldn't open it again.
  // After a checkout it waits for the plan, also over a reload.
  useEffect(() => {
    if ((inviting || promoting !== null) && !checkoutDone)
      router.replace(pathname);
  }, [inviting, promoting, checkoutDone, router, pathname]);
  return membership ? (
    <MembersPanel
      startInviting={inviting}
      startPromoting={promoting}
      checkoutDone={checkoutDone}
      plan={user?.plan}
    />
  ) : (
    // The API hides the members routes while collaboration is off.
    <p className="text-sm text-muted-foreground">
      Members aren&apos;t available yet.
    </p>
  );
}
