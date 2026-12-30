"use client";

import Link from "next/link";
import { Card, CardContent } from "@loreum/ui/card";
import { ProjectDetailsPanel } from "@/components/project-details-panel";
import { ProjectThemePanel } from "@/components/project-theme-panel";
import { WorldCreditPanel } from "@/components/world-credit-panel";
import { useMembership, useWorldAccess } from "@/lib/members";
import { useProject } from "@/lib/project-context";

export default function SettingsPage() {
  const { project } = useProject();
  const { isAdmin, readOnly } = useWorldAccess();
  const isPlayer = useMembership()?.role === "PLAYER";

  if (!isAdmin) {
    return (
      <div className="space-y-4 text-sm text-muted-foreground">
        <p>
          The world&apos;s name, visibility, look, and credit are changed by its
          owner and members with admin rights.
        </p>
        {/* A player has no side menu to find this page in. */}
        {isPlayer && !readOnly && (
          <p>
            <Link
              href={`/projects/${project.slug}/settings/connect`}
              className="text-link underline-offset-4 hover:underline"
            >
              Connect AI and API keys
            </Link>
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <Card>
        <CardContent>
          <ProjectDetailsPanel />
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <ProjectThemePanel />
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <WorldCreditPanel />
        </CardContent>
      </Card>
    </div>
  );
}
