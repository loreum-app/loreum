"use client";

import { ApiKeysPanel } from "@/components/api-keys-panel";
import { ConnectAiPanel } from "@/components/connect-ai-panel";
import { useWorldAccess } from "@/lib/members";
import { useProject } from "@/lib/project-context";

export default function ConnectSettingsPage() {
  const { project } = useProject();
  const { readOnly } = useWorldAccess();

  if (readOnly) {
    return (
      <p className="text-sm text-muted-foreground">
        You can only read this world, so you can&apos;t make API keys or connect
        an AI app here.
      </p>
    );
  }
  return (
    <div className="space-y-10">
      <ConnectAiPanel projectSlug={project.slug} />
      <ApiKeysPanel projectSlug={project.slug} />
    </div>
  );
}
