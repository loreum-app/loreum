"use client";

import { useRouteParams } from "@/lib/use-route-params";
import { ProjectDetailsPanel } from "@/components/project-details-panel";
import { ProjectThemePanel } from "@/components/project-theme-panel";
import { WorldCreditPanel } from "@/components/world-credit-panel";
import { ConnectAiPanel } from "@/components/connect-ai-panel";
import { ApiKeysPanel } from "@/components/api-keys-panel";
import { useMembership } from "@/lib/members";

export default function SettingsPage() {
  const params = useRouteParams<{ slug: string }>();
  const membership = useMembership();
  // Null while collaboration is off, when the owner is the only one here.
  const isAdmin = membership === null || membership.isAdmin;

  return (
    <div className="p-4 md:p-6">
      <h1 className="mb-6">Settings</h1>
      <div className="max-w-3xl space-y-10">
        {isAdmin ? (
          <>
            <ProjectDetailsPanel />
            <ProjectThemePanel />
            <WorldCreditPanel />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            The world&apos;s name, visibility, look, and credit are changed by
            its owner and members with admin rights.
          </p>
        )}
        <ConnectAiPanel projectSlug={params.slug} />
        <ApiKeysPanel projectSlug={params.slug} />
      </div>
    </div>
  );
}
