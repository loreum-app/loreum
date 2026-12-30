"use client";

import { ExportPanel } from "@/components/export-panel";
import { useWorldAccess } from "@/lib/members";

export default function ExportSettingsPage() {
  const { isAdmin } = useWorldAccess();
  return isAdmin ? (
    <ExportPanel />
  ) : (
    <p className="text-sm text-muted-foreground">
      Only the owner and members with admin rights can export this world.
    </p>
  );
}
