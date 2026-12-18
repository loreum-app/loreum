import Link from "next/link";
import { Lock, TriangleAlert } from "lucide-react";
import type { OverLimitNotice } from "@loreum/types";
import { formatBillingDate } from "@/lib/billing";

const link =
  "font-medium underline decoration-signal decoration-2 underline-offset-4";

/** On the projects list while the account has more worlds than its plan allows. */
export function OverLimitBanner({ notice }: { notice: OverLimitNotice }) {
  const passed = notice.worlds.some((world) => world.readOnly);
  return (
    <div
      role="alert"
      className="mb-6 flex gap-3 rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm"
    >
      <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
      <p>
        {passed
          ? "Your plan covers fewer worlds than you have, so some are read-only. "
          : `Your plan covers fewer worlds than you have. On ${formatBillingDate(notice.readOnlyAfter)} all but one of the worlds you made since billing started become read-only. `}
        <Link href="/account#plan" className={link}>
          {passed ? "Manage your worlds" : "Choose the world you keep editing"}
        </Link>
      </p>
    </div>
  );
}

/** At the top of a read-only world's workspace. */
export function ReadOnlyWorldBanner() {
  return (
    <div
      role="status"
      className="flex items-start gap-2 border-b bg-muted/60 px-4 py-2 text-sm"
    >
      <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <p>
        This world is read-only because your plan covers fewer worlds than you
        have. You can read and export it, and nothing in it is deleted.{" "}
        <Link href="/account#plan" className={link}>
          Upgrade or choose the world you keep editing
        </Link>
      </p>
    </div>
  );
}

/**
 * At the top of the workspace for a member the owner's plan made
 * read-only. The owner can choose who stays active or change the plan.
 */
export function ReadOnlyMemberBanner({ ownerName }: { ownerName: string }) {
  return (
    <div
      role="status"
      className="flex items-start gap-2 border-b bg-muted/60 px-4 py-2 text-sm"
    >
      <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <p>
        You can read this world but not change it, because {ownerName}&apos;s
        plan covers fewer members than the world has. {ownerName} can keep you
        active from the Members page or change their plan.
      </p>
    </div>
  );
}
